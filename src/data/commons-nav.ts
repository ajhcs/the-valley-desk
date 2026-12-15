import { html } from "../ingest/public-directory-ui";

const path = "/discover/data";

/** The tools of the workspace. The first opens at the commons address itself. */
const tools = [
  ["explore", "County explorer", path],
  ["comparisons", "Two counties", `${path}?view=comparisons`],
  ["measures", "Measures", `${path}?view=measures`],
  ["sites", "Service sites", `${path}?view=sites`],
  ["hospital-index", "Hospitals", `${path}?view=hospital-index`],
  ["research", "Research activity", `${path}?view=research`],
  ["coverage", "Data coverage", `${path}?view=coverage`],
  ["records", "Source records", `${path}?view=records`],
] as const;

/** Every commons page carries its tools, so a reader can move between them without going back. */
export function commonsNavigation(section: string, hospital = false, research = true) {
  const current = hospital ? "hospital-index" : section === "measure" || section === "catalog" ? "measures" : section;
  const visible = tools.filter(([id]) => research || id !== "research");
  const label = visible.find(([id]) => id === current)?.[1] ?? "All tools";
  const links = visible.map(([id, name, href]) =>
    `<a href="${html(href)}"${id === current ? ' aria-current="page"' : ""}>${name}</a>`).join("");
  return `<nav class="commons-tabs" aria-label="Data Commons tools">
    <div class="commons-wide">${links}</div>
    <details class="commons-menu"><summary><span>${label}</span> All tools</summary><div>${links}</div></details>
  </nav>`;
}

/** A short, keyboard-accessible switcher for a second level of tools on narrow screens. */
export function sectionChoices(label: string, current: string, links: string) {
  return `<details class="section-choices"><summary><span>${html(current)}</span>${html(label)}</summary><div>${links}</div></details>${links}`;
}
