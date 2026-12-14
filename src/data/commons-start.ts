import { html } from "../ingest/public-directory-ui";
import { countyNames, QueryError } from "./commons-query";

const choices = [
  ["hospital", "Check hospital evidence", "view=coverage&unit=hospital"],
  ["history", "Find closures and service changes", "view=history"],
  ["finance", "Trace a Medicare cost report", "view=finances"],
  ["sites", "Locate a health service", "view=sites"],
  ["county", "Review county measures", "view=coverage&unit=county"],
  ["poverty", "Calculate poverty rates by tract", "view=coverage&unit=tract&question=poverty_positive_base"],
  ["institution", "Find research by institution", "view=coverage&unit=institution"],
  ["organization", "Check organization records", "view=coverage&unit=organization"],
  ["town", "Look up a municipality", "view=coverage&unit=municipality"],
] as const;

const path = "/discover/data";

// Use the public, shareable URL of the selected tool. Never redirect to caller-supplied URLs.
export function startDestination(params: URLSearchParams) {
  const choice = choices.find(([id]) => id === params.get("task"));
  const county = params.get("county") ?? "";
  if (!choice || county && !Object.hasOwn(countyNames, county) ||
      params.getAll("task").length !== 1 || params.getAll("county").length > 1)
    throw new QueryError("Choose a question and one of the nine regional counties.");
  const target = new URLSearchParams(choice[2]);
  const finance = choice[0] === "finance";
  if (county) target.set(finance ? "cms_county" : "county", county);
  return path + "?" + target + (finance ? "#facilities" : "");
}

export function researchStart(params: URLSearchParams) {
  const county = params.get("reference");
  const options = Object.entries(countyNames).sort(([, a], [, b]) => a.localeCompare(b));
  return `<section class="commons-start" aria-labelledby="start-heading">
    <p class="commons-kicker">Explore the region</p>
    <h2 id="start-heading">What do you want to find?</h2>
    <form action="${path}" method="get">
      <input type="hidden" name="view" value="start">
      <label>Research question<select name="task">${choices.map(([id, label]) =>
        `<option value="${id}"${params.get("task") === id ? " selected" : ""}>${html(label)}</option>`).join("")}</select></label>
      <label>County<select name="county"><option value="">All nine counties</option>${options.map(([id, name]) =>
        `<option value="${id}"${county === id ? " selected" : ""}>${html(name)}, ${id.startsWith("34") ? "NJ" : "PA"}</option>`).join("")}</select></label>
      <button type="submit">Explore data <span aria-hidden="true">→</span></button>
    </form>
    <nav aria-label="Frequently used records"><a href="${path}?view=history">Hospital history</a>
      <a href="${path}?view=finances#facilities">CMS reports</a>
      <a href="${path}?view=finances#filers">IRS returns</a></nav>
    <p class="muted">A Medicare report can cover several campuses. A tax return covers the filing organization.</p>
  </section>`;
}
