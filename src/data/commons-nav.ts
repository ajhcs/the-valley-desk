import { icon } from "../ingest/public-directory-icons";
import { hospitalNavigation, hospitalToolLabel } from "./commons-hospital-nav";
import { html } from "../ingest/public-directory-ui";

const path = "/discover/data";

/** The tools of the workspace. The first opens at the commons address itself. */
const tools = [
  ["explore", "County explorer", path, "regional"],
  ["comparisons", "Two counties", `${path}?view=comparisons`, "compare-counties"],
  ["measures", "Measures", `${path}?view=measures`, "hospital-finances"],
  ["sites", "Service sites", `${path}?view=sites`, "place"],
  ["hospital-index", "Hospitals", `${path}?view=hospital-index`, "institution"],
  ["research", "Research activity", `${path}?view=research`, "study"],
  ["coverage", "Data coverage", `${path}?view=coverage`, "dataset"],
  ["records", "Source records", `${path}?view=records`, "research-data"],
] as const;

/** Every commons page carries its tools, so a reader can move between them without going back. */
export function commonsNavigation(section: string, hospital = false, research = true, county = "") {
  const current = hospital ? "hospital-index" : section === "measure" || section === "catalog" ? "measures" : section;
  const visible = tools.filter(([id]) => research || id !== "research");
  const label = visible.find(([id]) => id === current)?.[1] ?? "All tools";
  const links = visible.map(([id, name, href, glyph]) =>
    `<a href="${html(href)}"${id === current ? ' aria-current="page"' : ""}>${icon(glyph)}${name}</a>`).join("");
  if (hospital) {
    return `<div class="hospital-tools">
      <details class="tools-switch"><summary>${icon("tools")}All tools<span>${html(hospitalToolLabel(section))}</span></summary>
        <nav class="tools-links" aria-label="Data Commons tools">${links}</nav>
      </details>${hospitalNavigation(section, county)}
    </div>`;
  }
  return `<nav class="commons-tabs" aria-label="Data Commons tools">
    <div class="commons-wide">${links}</div>
    <details class="commons-menu"><summary><span>${label}</span>${icon("tools")} All tools</summary><div>${links}</div></details>
  </nav>`;
}

/** A short, keyboard-accessible switcher for a second level of tools on narrow screens. */
export function sectionChoices(label: string, current: string, links: string) {
  return `<details class="section-choices"><summary><span>${html(current)}</span>${html(label)}</summary><div>${links}</div></details>${links}`;
}
