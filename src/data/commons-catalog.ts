import { displayUnit, rankingMeta } from "./commons-units";
import { httpsUrl } from "../ingest/public-directory-data";
import { rows } from "../ingest/public-directory-research";
import { html, count } from "../ingest/public-directory-ui";
import { regionalDataId, regionalDataPath } from "../ingest/regional-data-contract";
import type { DatasetRow, findMeasures } from "./commons";
import type { DirectoryContext } from "./coverage-institutions";

type Result = Awaited<ReturnType<typeof findMeasures>>;
type Catalog = {
  directory?: DirectoryContext;
  found: Result;
  list: DatasetRow[];
  topics: { topic: string; n: number }[];
  params: URLSearchParams;
  countyCoverage: Map<string, number>;
  searchForm: string;
  api: string;
  datasetLink: (dataset: DatasetRow) => string;
  geoLabels: Record<string, string>;
  placesReleases: Record<string, string>;
  commonsPath: string;
  filtered: boolean;
};

/** The Commons and regional directory have different inventories and visibility rules. */
async function visibleDatasets({ directory, list }: Catalog) {
  const db = directory?.VALLEY_DESK_DB;
  const ids = list.map(d => d.id).filter(id => regionalDataId.test(id));
  if (!db || !ids.length) return new Set<string>();
  try {
    const matches = await rows<{ id: string }>(db,
      "SELECT id FROM research_visible WHERE kind='regional-data' AND id IN (SELECT value FROM json_each(?))",
      JSON.stringify(ids));
    return new Set(matches.map(d => d.id));
  } catch {
    // An unavailable directory must not prevent access to the publisher or the measures.
    return new Set<string>();
  }
}

function sourceCredit(source: DatasetRow, visible: Set<string>, release?: string) {
  const listed = visible.has(source.id);
  const href = listed ? regionalDataPath(source.id) : httpsUrl(source.source_url);
  const caption = [source.publisher, release && !source.title.includes(release + " release") ? `CDC release ${release}` : ""].filter(Boolean).join(" · ");
  if (!href) return html(caption);
  return `${html(caption)} · <a href="${html(href)}"${listed ? "" : ' rel="noreferrer"'}>${listed ? "Details" : "Source"}<span class="sr-only"> for ${html(source.title)}</span></a>`;
}

/** The chart's counts keep the current search, geography and dataset filters.
 * Switching topics starts at the first matching measure. */
function browseUrl(catalog: Catalog, from: number, topic = catalog.params.get("topic")) {
  const params = new URLSearchParams({ view: "measures" });
  for (const key of ["q", "geo_type", "dataset"]) {
    const value = catalog.params.get(key);
    if (value) params.set(key, value);
  }
  if (topic) params.set("topic", topic);
  if (from > 0) params.set("measures_from", String(from));
  return html(catalog.commonsPath + "?" + params);
}

function topicPlot(catalog: Catalog) {
  const sorted = [...catalog.topics].sort((a, b) => b.n - a.n || a.topic.localeCompare(b.topic));
  if (!sorted.length) return "";
  const current = catalog.params.get("topic");
  const items = sorted.map(({ topic, n }) => {
    const link = browseUrl(catalog, 0, topic);
    return `<li><a href="${link}"${topic === current ? ' aria-current="true"' : ""}>
      <span>${html(topic)}</span><b>${count(n)}</b>
      <svg viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect width="${100 * n / sorted[0]!.n}" height="4"/></svg>
    </a></li>`;
  });
  return `<aside class="catalog-topics" aria-label="Measures by topic"><h2>Measures by topic</h2>
    <ul>${items.slice(0, 6).join("")}</ul>
    <details${items.length <= 6 ? ' class="catalog-few-topics"' : ""}><summary>All topics (${count(items.length)})</summary><ul>${items.join("")}</ul></details>
  </aside>`;
}

function measureGroups(catalog: Catalog, visible: Set<string>) {
  const groups = new Map<string, Result["measures"]>();
  const sources = new Map(catalog.list.map((d) => [d.id, d]));
  for (const measure of catalog.found.measures) {
    const group = groups.get(measure.dataset_id);
    if (group) group.push(measure);
    else groups.set(measure.dataset_id, [measure]);
  }

  return [...groups].map(([id, measures]) => {
    const source = sources.get(id);
    const release = catalog.placesReleases[id];
    const periodName = release ? "BRFSS survey year" : "Period";
    const entries = measures.map((m) => {
      const period = m.period_start && m.period_end && m.period_start !== m.period_end
        ? `${m.period_start} to ${m.period_end}` : m.period_start || m.period_end || rankingMeta(m.id)?.sourceYears || "not stated";
      const geography = m.geo_types.map((g) => catalog.geoLabels[g] ?? g).join(", ") || "Not stated";
      const link = `<a href="${catalog.commonsPath}?measure=${encodeURIComponent(m.id)}">${html(m.label)}</a>`;
      const n = catalog.countyCoverage.get(m.id);
      const area = n ? `${n} ${n === 1 ? "county" : "counties"}` : geography;
      return { area, period, link, unit: displayUnit(m.id, m.unit).unit, rows: `${count(m.n)} ${m.n === 1 ? "row" : "rows"}` };
    });
    // Each shared label describes just the measures shown in this group. Put exceptions next to their links.
    const common = (key: "area" | "period" | "unit" | "rows") => {
      const values = new Map<string, number>();
      for (const e of entries) values.set(e[key], (values.get(e[key]) ?? 0) + 1);
      const majority = [...values].find(([value, n]) => value && n > entries.length / 2);
      return majority && entries.length > 1 ? majority[0] : "";
    };
    const area = common("area"), period = common("period"), unit = common("unit"), rows = common("rows");
    const exceptions = entries.some((e) => (area && area !== e.area) || (period && period !== e.period) || (unit && unit !== e.unit) || (rows && rows !== e.rows));
    const scope = [area, period && `${periodName} ${period}`, unit, rows && rows + " per measure", exceptions && "except where shown"].filter(Boolean).join(" · ");
    const results = `<ul class="catalog-measure-index">${entries.map((e) => {
      const info = [area !== e.area && e.area, period !== e.period && periodName + " " + e.period, unit !== e.unit && (e.unit || "Unit not stated"), rows !== e.rows && e.rows].filter(Boolean).join(" · ");
      return `<li>${e.link}${info ? `<small>${html(info)}</small>` : ""}</li>`;
    }).join("")}</ul>`;
    return `<section class="catalog-source">
      <header><h3>${html(measures[0]!.dataset_title)}</h3>${source ? `<p>${sourceCredit(source, visible, release)}</p>` : ""}</header>
      ${scope ? `<p class="catalog-common-scope">${html(scope)}</p>` : ""}${results}</section>`;
  }).join("");
}

export async function measureCatalog(catalog: Catalog) {
  const { found, list, searchForm, api, datasetLink, commonsPath } = catalog;
  const visible = await visibleDatasets(catalog);
  const { total, from, size, measures } = found;
  const reset = `${commonsPath}?view=measures`;
  const title = `${count(total)} ${total === 1 ? "measure" : "measures"}`;
  const paginated = measures.length > 0 && (from > 0 || total > size);
  const range = paginated ? `${count(from + 1)}–${count(from + measures.length)} of ${count(total)}` : "";
  const pager = paginated ? `<nav class="catalog-pager" aria-label="Measure pages">
    ${from > 0 ? `<a rel="prev" href="${browseUrl(catalog, Math.max(0, from - size))}">Previous measures</a>` : ""}
    <span>${range}</span>
    ${from + size < total ? `<a rel="next" href="${browseUrl(catalog, from + size)}">Next measures</a>` : ""}
  </nav>` : "";
  const empty = total
    ? `<p class="catalog-empty">This page is beyond the ${title} in this selection. <a href="${browseUrl(catalog, Math.floor((total - 1) / size) * size)}">Open the last page</a>.</p>`
    : `<p class="catalog-empty">No measures match these filters. <a href="${reset}">Browse all measures</a>.</p>`;
  const term = (catalog.params.get("source_q") ?? "").trim().slice(0, 100);
  const sources = list.filter(d => [d.title, d.publisher, d.id].some(value => value.toLowerCase().includes(term.toLowerCase())));
  const selectedId = catalog.params.get("dataset");
  const selected = selectedId ? list.find((d) => d.id === selectedId) : null;
  const selectedFilters = [
    catalog.params.get("q"), catalog.params.get("topic"),
    catalog.geoLabels[catalog.params.get("geo_type") ?? ""] ?? catalog.params.get("geo_type"),
    selected?.title ?? selectedId,
  ].filter(Boolean);
  return {
    status: 200, title: "Explore measures",
    content: `<div class="measure-catalog">
      <h1>Explore measures</h1>${searchForm}
      <div class="catalog-layout"><div class="catalog-results">
        <header class="catalog-tally"><h2>${title}</h2>${range ? `<span>Showing ${range}</span>` : ""}</header>
        ${catalog.filtered ? `<p class="catalog-selection">${html(selectedFilters.join(" · "))} <a href="${reset}">Clear filters</a></p>` : ""}
        ${measures.length ? measureGroups(catalog, visible) : empty}${pager}
      </div>${topicPlot(catalog)}</div>
      <details class="catalog-directory" id="sources"${catalog.params.has("source_q") ? " open" : ""}><summary>Browse all ${count(list.length)} datasets</summary>
      <form class="source-lookup" action="${commonsPath}#sources" role="search" aria-label="Commons datasets">
        <input type="hidden" name="view" value="measures">
        <label>Dataset, publisher or ID <input type="search" name="source_q" maxlength="100" value="${html(term)}"></label>
        <button class="button primary" type="submit">Search</button>
      </form>
      ${term ? `<p>${count(sources.length)} of ${count(list.length)} datasets matched. <a href="${reset}&amp;source_q=#sources">Clear search</a></p>` : ""}
      <ul>${sources.map((d) => `<li><span>${datasetLink(d)} <small>${sourceCredit(d, visible)}</small></span>
        <span>${count(d.row_count)} ${d.kind === "places" ? "sites" : "values"}</span></li>`).join("")}</ul></details>
      <details class="catalog-directory"><summary>API access</summary>${api}</details>
    </div>`,
  };
}
