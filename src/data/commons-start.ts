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
