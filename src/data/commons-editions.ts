import { graphicCorrection } from "./graphic-correction";
import metadata from "../../graphics/edition.json" with { type: "json" };
import graphics from "../../graphics/catalog.json" with { type: "json" };
import { noProjects } from "../ingest/public-directory-data";
import { renderDirectoryPage, type DirectoryNav } from "../ingest/public-directory-page";
import { html } from "../ingest/public-directory-ui";
import { commonsNavigation } from "./commons-nav";

export { graphics };
export const graphicIndex = "/discover/data/graphics";
const endpoint = "/api/data/v1/graphics";
const { edition } = metadata;
const displayDate = (day: string) => new Date(day).toLocaleDateString("en-US", {
  year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
});
const date = displayDate(edition);
const assets = "/graphic-assets/" + edition + "/";
const sections = [...new Set(graphics.map(g => g.topic))];
type Graphic = typeof graphics[number];
const entry = (slug: string) => graphics.find(g => g.slug === slug);
const sectionId = (name: string) => name.toLowerCase().replaceAll(" ", "-");
const resources = (item: Graphic) => "/graphic-resources/" + edition + "/" + item.slug + "/";
const priceReview = (item: Graphic) => metadata.priceReview.graphics.includes(item.slug);
const file = (item: Graphic, kind: "edition" | "manifest") =>
  resources(item) + kind + (priceReview(item) ? "-review-" + metadata.priceReview.date : "") + ".json";
const shortcut = (item: Graphic) => graphicIndex + "/" + item.slug;
const pagePath = (item: Graphic) => shortcut(item) + "/" + edition;
const apiPath = (item: Graphic) => endpoint + "/" + item.slug + "/" + edition;

export const graphicSitemap = [graphicIndex, ...graphics.map(pagePath)];

// Opening findings use one checked set of filters. The URL of an interactive
// selection must never be presented as evidence for the default comparison.
export function record(g: Graphic, origin: string) {
  const correction = graphicCorrection(edition, g.slug);
  return {
    ...(correction && { correction }),
    id: g.slug, title: g.title, topic: g.topic, edition, url: origin + pagePath(g),
    api: origin + apiPath(g), opening_answer: g.answer, scope: g.scope,
    source: { name: g.publisher, url: g.url },
    data: origin + file(g, "edition"), manifest: origin + file(g, "manifest"),
    citation: "The Valley Desk. " + g.title + ". " + date + " edition. " +
      (priceReview(g) ? "Payer correction " + displayDate(metadata.priceReview.date) + ". " : "") + origin + pagePath(g),
  };
}

const cache = "public, max-age=300";
const jsonType = "application/json; charset=utf-8";
const htmlType = "text/html; charset=utf-8";
export function editionJson(request: Request, value: unknown, status = 200) {
  const allowed = "GET, HEAD, OPTIONS";
  const headers = {
    "cache-control": status === 200 ? cache : "no-store", "content-type": jsonType,
    "access-control-allow-origin": "*", "access-control-allow-methods": allowed,
    "access-control-allow-headers": "Content-Type, If-None-Match", "x-robots-tag": "noindex",
  };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }),
      { status: 405, headers: { ...headers, "cache-control": "no-store", allow: allowed } });
  }
  return new Response(request.method === "HEAD" ? null : JSON.stringify(value), { status, headers });
}

export function graphicApi(request: Request, origin: string) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, "");
  const name = path.slice(endpoint.length + 1).split("/")[0];
  const item = entry(name);
  if (item && [endpoint + "/" + name, apiPath(item)].includes(path) && !url.search) {
    return editionJson(request, record(item, origin));
  }
  if (path !== endpoint) return editionJson(request, { error: "not_found", catalog: origin + endpoint }, 404);
  const query = url.searchParams.get("q")?.trim() ?? "";
  if ([...url.searchParams].some(([k]) => k !== "q") || url.searchParams.getAll("q").length > 1 || query.length > 160) {
    return editionJson(request, { error: "invalid_query", message: "Use one q of up to 160 characters." }, 400);
  }
  const matches = filterGraphics(query);
  return editionJson(request, {
    name: "The Valley Desk graphics", edition, url: origin + graphicIndex, total: matches.length,
    how_to_read: "Each answer describes the opening selection. Check the source period and scope. Match each row to its table’s columns from left to right. Keep nulls. The manifest lists all additional files with sizes and SHA-256 checksums.",
    graphics: matches.map(g => record(g, origin)),
  });
}

function filterGraphics(query: string) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  return graphics.filter(g => {
    const words = [g.title, g.topic, g.answer, g.publisher, g.scope, g.slug].join(" ").toLowerCase();
    return tokens.every(token => words.includes(token));
  });
}

const markup = (x: unknown) => JSON.stringify(x).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e").replaceAll("&", "\\u0026");
const link = (url: string, name: string) => `<a href="${html(url)}">${html(name)}</a>`;

function drawing(g: Graphic, origin: string, nonce: string | undefined, dataOnly: boolean, filtered: boolean) {
  const p = pagePath(g), data = record(g, origin);
  const { correction } = data;
  const notice = correction ? [correction, ...(correction.previous ?? [])].map((item, i) => {
    const links = item.sources.map(s => {
      if ("pages" in s && s.pages) return link(s.url, s.name + (s.pages.length === 1 ? ", page " : ", pages ") + s.pages.join(" and "));
      if ("kind" in s && s.kind === "reference") return link(s.url, s.name);
      if ("kind" in s && s.kind === "dataset") return link(s.url, s.name) + (s.locator ? " (" + html(s.locator) + ")" : "");
      return link(s.url, s.name + " file");
    });
    return `<p${i === 0 ? ' id="correction"' : ""}><strong>Corrected ${displayDate(item.date)}.</strong>
      ${html(item.note)} See ${links.join(links.length > 2 ? ", " : " and ")}.</p>`;
  }).join("") : "";
  const d3 = g.slug === "hospital-labels" || g.slug === "hospital-repayments";
  const schema = {
    "@context": "https://schema.org", "@type": "Dataset", "@id": origin + p + "#data",
    name: g.title, description: g.answer + " " + g.scope, url: data.url, version: edition,
    ...(correction && { dateModified: correction.date }),
    isAccessibleForFree: true, creator: { "@type": "Organization", name: "The Valley Desk", url: origin },
    isBasedOn: g.url, citation: g.publisher + ". " + g.url, identifier: data.api,
    distribution: [{ "@type": "DataDownload", name: "Opening tables", contentUrl: data.data, encodingFormat: "application/json" },
      { "@type": "DataDownload", name: "Complete file list and checksums", contentUrl: data.manifest, encodingFormat: "application/json" }],
  };
  // A direct request with a selection gets a labeled opening comparison while
  // the browser restores it. Crawlers and browsers without JS see the same text.
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${html(g.title)} · The Valley Desk</title>
<meta name="description" content="${html(g.answer)}">
${filtered || dataOnly ? '<meta name="robots" content="noindex, follow">' : ""}
<link rel="canonical" href="${html(data.url)}">
<link rel="icon" href="/mark-a-fold.svg" type="image/svg+xml">
<link rel="alternate" type="application/json" href="${apiPath(g)}">
<meta property="og:type" content="article"><meta property="og:url" content="${html(data.url)}">
<meta property="og:title" content="${html(g.title)}"><meta property="og:description" content="${html(g.answer)}">
<meta property="og:site_name" content="The Valley Desk">
<script src="/theme.js"></script>
<link rel="stylesheet" href="${assets}edition.css">
${dataOnly ? "" : `<link rel="stylesheet" href="${assets}${g.slug}.css">
<link rel="preload" href="${file(g, "edition")}" as="fetch" crossorigin>
${d3 ? `<script src="${assets}d3-7.9.2.js"></script>` : ""}
<script type="module" src="${assets}${g.slug}.js${priceReview(g) ? "?review=" + metadata.priceReview.date : ""}"></script>`}
<script type="application/ld+json"${nonce ? ` nonce="${html(nonce)}"` : ""}>${markup(schema)}</script>
</head><body>
<nav id="graphic-nav" aria-label="Graphic">
  <a class="graphic-home" href="/" aria-label="The Valley Desk"><img class="graphic-logo" width="21" height="23" alt="" src="/mark-a-fold.svg"><span>The Valley Desk</span></a>
  <time datetime="${edition}">${date} edition</time>
  <a class="graphic-back" href="${graphicIndex}#${sectionId(g.topic)}">Graphics</a>
  ${dataOnly ? link(p, "Open graphic") : correction ? link(p + "/data#correction", "Data & correction") : link(p + "/data", "Source & data")}
</nav>
<article id="graphic-opening">
  <p>${html(g.topic)} · ${date} edition</p>
  <h1>${html(g.title)}</h1>
  <p id="graphic-warning" role="alert" hidden></p>
  ${filtered || dataOnly ? "<h2>Opening comparison</h2>" : ""}
  <p class="graphic-answer">${html(g.answer)}</p><p>${html(g.scope)}</p>
  ${notice}
  <p>Source · ${link(g.url, g.publisher)}</p>
  <p>${link(file(g, "edition"), "Opening tables (JSON)")} · ${link(file(g, "manifest"), "All files and checksums")} · ${link(apiPath(g), "Citation and API")}</p>
  ${dataOnly ? `<p>${link(p, "Open the interactive graphic")} to change the comparison and download your selection as a CSV.</p>
    <p>Each table in the JSON file has an ordered set of columns. Match each row to those columns from left to right. Leave missing values blank. The file list includes any additional years, maps or lookups the comparison uses.</p>
    ${priceReview(g) ? `<h2>Earlier tables</h2>
    <p>These files preserve earlier results for readers checking a citation. Use the corrected opening tables above for new comparisons.</p>
    <ul>${[["original", "First publication"], ["review-2026-12-26", "December 26 date correction"]].map(([suffix, label]) =>
      `<li>${label} · ${link(resources(g) + "edition-" + suffix + ".json", "Opening tables")} · ${link("/graphic-resources/" + edition + "/pricing/plans-" + suffix + ".json", "Plan rates")}</li>`).join("")}</ul>` : ""}
    <h2>Cite this comparison</h2><p>${html(data.citation)}</p>
    <p>For a different selection, use the graphic’s Share button to copy the address and its source button to check the dates and definitions.</p>` : ""}
  <p>${link(graphicIndex, "All graphics")} · ${link("/discover/data", "Data Commons")}</p>
</article></body></html>`;
}

function lead() {
  // Both lengths start at zero and share the five-hour scale.
  const row = (who: string, minutes: number, color: string) => `<div class="gc-row">
    <div><strong>${who}</strong> ${Math.floor(minutes / 60)}h ${minutes % 60}m</div>
    <svg viewBox="0 0 300 23" role="img" aria-label="${minutes} minutes" class="gc-${color}">
      <path fill="currentColor" d="M0 1H${minutes - 7}Q${minutes} 1 ${minutes} 8V15Q${minutes} 22 ${minutes - 7} 22H0Z"/>
      ${[12, 22, 32, 42, 52].map(x => `<circle cx="${x}" cy="11.5" r="2.35" fill="var(--paper)"/>`).join("")}
      <path d="M70 1V22M74 1V22" stroke="var(--paper)" stroke-width="1"/>
    </svg></div>`;
  return `<section class="gc-lead" aria-labelledby="gc-question">
    <div><h2 id="gc-question">How long did an emergency visit last?</h2>
      <p>In 2025, the median visit at the Hospital of the University of Pennsylvania lasted <strong>67 minutes longer</strong> than at Cooper. Both times run from arrival to departure for nonpsychiatric patients sent home.</p>
      <a class="gc-go" href="${graphicIndex}/emergency-visits/${edition}">Compare emergency departments <span aria-hidden="true">→</span></a>
    </div>
    <figure>${row("HUP · two campuses", 277, "first")}${row("Cooper Hospital", 210, "second")}
      <div class="gc-axis" aria-hidden="true"><span>0</span><span>1h</span><span>2h</span><span>3h</span><span>4h</span><span>5h</span></div>
      <figcaption>Median visit duration · Medicare, 2025</figcaption>
    </figure>
  </section>`;
}

function directoryGraphics(nav: DirectoryNav) {
  const listings = [
    link("/discover/data?view=neighborhoods", "On opposite sides of a census boundary"),
    link("/discover/data?view=hospital&id=facility%3A390111#finances", "One hospital’s finances, return by return"),
  ];
  if (nav.studies) {
    const studies = "/discover/works?kind=study#studies";
    listings.push(link(studies, "Study recruitment by site"), link(studies + "?view=early", "Studies that ended early"),
      link(studies + "?view=conditions", "Conditions studied over time"));
  }
  if (nav.publications) {
    listings.push(link("/discover/connections", "Shared papers across institutions"));
    for (const [key, name] of Object.entries({
      journals: "Papers by journal", shelves: "Where an institution publishes", topics: "Institutions by topic",
      words: "Words in paper titles", between: "Which papers connect two studies?", groups: "Where two title subjects overlap",
      bylines: "How long are the bylines?", books: "Institutional connections through papers",
    })) listings.push(link("/discover/journals?mode=" + key, name));
  }
  return `<section id="current" class="gc-directory"><h2>In the current directory</h2>
    <ul>${listings.map(l => `<li>${l}</li>`).join("")}</ul></section>`;
}

function collection(query: string, nav: DirectoryNav) {
  const list = filterGraphics(query);
  const topics = sections.map(name => ({ name, id: sectionId(name), items: list.filter(g => g.topic === name) }))
    .filter(s => s.items.length);
  const results = query ? `<p>${list.length} ${list.length === 1 ? "match" : "matches"} for “${html(query)}” · ${link(graphicIndex, "See all graphics")}</p>` : "";
  return `<article class="frame page data-page">${commonsNavigation("graphics")}
    <div class="gc">
      <header class="gc-top"><div><h1>Graphics</h1><p>${graphics.length} comparisons · ${date} edition</p></div>
        <form action="${graphicIndex}" role="search" method="get">
          <label for="gc-filter">Find a graphic</label><div><input id="gc-filter" name="q" type="search" maxlength="160" value="${html(query)}" placeholder="Hospital, topic or source">
          <button class="button primary" type="submit">Search</button></div>
        </form></header>
      ${query ? results : lead()}
      <div class="gc-catalog">
        <nav aria-label="Graphic topics">${topics.map(t => `<a href="#${t.id}">${html(t.name)} <span>${t.items.length}</span></a>`).join("")}
          ${link("#current", "Current directory")}${link("/discover/data/answers", "Research questions")}${link(endpoint, "Catalog API")}
        </nav>
        <div>${topics.map(t => `<section id="${t.id}" class="gc-group"><h2>${html(t.name)}</h2><ul>${t.items.map(g =>
          `<li><h3>${link(pagePath(g), g.title)}</h3><p>${html(g.answer)}${graphicCorrection(edition, g.slug) ? " " + link(pagePath(g) + "/data#correction", "Correction") : ""}</p></li>`).join("")}</ul></section>`).join("")}
          ${directoryGraphics(nav)}
        </div>
      </div>
    </div></article>`;
}

export function serveGraphic(request: Request, origin: string, nonce: string | undefined, nav: DirectoryNav, assetVersion?: string) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, "");
  const head = request.method === "HEAD";
  if (!head && request.method !== "GET") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  const item = entry(path.slice(graphicIndex.length + 1).split("/")[0]);
  if (item && [pagePath(item), shortcut(item)].some(p => path === p || path === p + "/data")) {
    return new Response(head ? null : drawing(item, origin, nonce, path.endsWith("/data"), !!url.search),
      { headers: { "content-type": htmlType, "cache-control": cache } });
  }
  const query = url.searchParams.get("q")?.trim() ?? "";
  const status = path !== graphicIndex ? 404 : query.length > 160 || url.searchParams.getAll("q").length > 1 ? 400 : 200;
  const title = status === 200 ? "Graphics" : status === 400 ? "Check the graphic search" : "Graphic not found";
  const page = head ? null : renderDirectoryPage({
    kind: "research", path, canonical: graphicIndex, title, summary: "Explore hospital care, prices, insurance, public health and research in the Delaware Valley.",
    robots: status !== 200 || url.search ? "noindex, follow" : undefined, stylesheets: ["commons.css", "commons-graphics.css"],
    content: status === 200 ? collection(query, nav) : `<article class="frame page data-page"><h1>${title}</h1>${link(graphicIndex, "All graphics")}</article>`,
  }, noProjects, origin, nonce, { ...nav, at: path }, assetVersion);
  return new Response(page, { status, headers: { "content-type": htmlType, "cache-control": "no-store" } });
}
