import type { CommonsEnv } from "./commons";
import { answerSitemap } from "./commons-answers";
import { graphicSitemap } from "./commons-editions";
import graphics from "../../graphics/edition.json" with { type: "json" };
import places from "../../scripts/regional-data/answers/county-coverage/2025/edition.json" with { type: "json" };

// Navigation only. A dated study cannot validate a source row, price or release history.
type Link = readonly [path: string, title: string];
const surveys: Link = ["/answers/county-coverage/2025", "CDC PLACES county estimates, 2025"];
const insurance: Link = ["/answers/poverty-insurance/2020-2024", "Census insurance estimates by income, 2020-2024"];
const graphic = (name: string, label: string): Link =>
  ["/graphics/" + name + "/" + graphics.edition, label + ", " + graphics.edition];

function selections(url: URL): Link[] {
  const p = url.searchParams;
  const path = url.pathname.replace(/\/$/, "");
  const page = path === "/discover/data";
  if ((!page && !path.startsWith("/api/data/v1/")) ||
      ["view", "unit", "format"].some(k => p.getAll(k).length > 1) ||
      (p.has("format") && p.get("format") !== "json") || p.has("measure") || p.has("places") || p.has("site")) return [];
  const view = page ? p.get("view") || (!url.search ? "explore" : "") : path.slice("/api/data/v1/".length);
  if (view === "provenance" && !page) {
    // The published answer covers this CDC edition only. Never imply an as-of
    // result, a different release, or a stratified observation was verified.
    const measure = p.get("measure_id");
    const item = places.indicators.find(i => i.AgeAdjPrv.id === measure || i.CrdPrv.id === measure);
    if (p.has("as_of") || places.corrections.length ||
        (p.has("release") && p.get("release") !== places.release) ||
        (p.has("dataset_id") && p.get("dataset_id") !== "regional:cdc-swc5-untb") ||
        (measure ? !item : !p.has("dataset_id")) ||
        (p.has("period") && p.get("period") !== String(item?.year)) ||
        (p.has("geo_id") && !places.counties.some(c => "county:" + c.fips === p.get("geo_id"))) ||
        ["age", "sex", "race", "other"].some(k => p.has(k))) return [];
    return [surveys];
  }
  if (view === "coverage" && p.has("id")) return [];
  const unit = view === "coverage" ? p.get("unit") || "hospital" : "";
  if (unit === "county" || ["explore", "explorer", "comparisons"].includes(view)) return [surveys, insurance];
  if (unit === "tract" || view === "neighborhoods") return [insurance, graphic("tract-filters", "Census tracts and CDC PLACES")];
  if (unit === "hospital" || ["hospital-coverage", "hospital-index"].includes(view))
    return [graphic("hospital-numbers", "Campuses sharing a Medicare number"), graphic("hospital-beds", "Hospital bed definitions")];
  if (["prices", "hospital-prices"].includes(view) &&
      !["file", "record", "code", "revision", "uncoded", "browse"].some(k => p.has(k)))
    return [graphic("billing-codes", "Billing codes on hospital price lists"), graphic("price-list-dates", "Hospital price list dates")];
  return [];
}

function links(url: URL, env?: CommonsEnv) {
  if (env?.DIRECTORY_PUBLIC_ENABLED !== "true") return [];
  return selections(url).filter(([path]) => path.startsWith("/graphics/")
    ? env.COMMONS_GRAPHICS_PAUSED !== "true" && graphicSitemap.includes("/discover/data" + path)
    : answerSitemap.includes("/discover/data" + path));
}

export function editionLinks(url: URL, env?: CommonsEnv, compact = false) {
  const items = links(url, env);
  if (!items.length) return "";
  if (compact) return `<p>Separate downloads with their own selections · ${items.map(([path, title]) =>
    `<a href="/discover/data${path}#downloads">${title}</a>`).join(" · ")}</p>`;
  return `<section><h2>Published editions</h2>
    <p>These studies open with their own selections. Your live filters do not carry over.</p>
    <ul>${items.map(([path, title]) => `<li><a href="/discover/data${path}">${title}</a></li>`).join("")}</ul></section>`;
}

export function relatedLinks(response: Response, request: Request, env: CommonsEnv) {
  if (response.status !== 503 || request.method !== "GET") return response;
  const items = links(new URL(request.url), env);
  if (items.length) {
    for (const [path, title] of items) response.headers.append("link",
      `</api/data/v1${path}>; rel="related"; type="application/json"; title="Separate edition - ${title}"`);
    response.headers.append("access-control-expose-headers", "link");
  }
  return response;
}
