import { html, count } from "../ingest/public-directory-ui";
import { regionalDataPath } from "../ingest/regional-data-contract";
import type { DatasetRow, findMeasures } from "./commons";

type Result = Awaited<ReturnType<typeof findMeasures>>;
type Catalog = {
  found: Result;
  list: DatasetRow[];
  topics: { topic: string; n: number }[];
  params: URLSearchParams;
  searchForm: string;
  api: string;
  datasetLink: (dataset: DatasetRow) => string;
  geoLabels: Record<string, string>;
  placesReleases: Record<string, string>;
  commonsPath: string;
  filtered: boolean;
};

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
    ${items.length > 6 ? `<details><summary>All ${count(items.length)} topics</summary><ul>${items.slice(6).join("")}</ul></details>` : ""}
  </aside>`;
}

function measureGroups(catalog: Catalog) {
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
    const subtitle = [source?.publisher, release && !measures[0]!.dataset_title.includes(release + " release") ? `CDC release ${release}` : ""].filter(Boolean).join(" · ");
    const periodName = release ? "BRFSS survey year" : "Period";
    const entries = measures.map((m) => {
      const period = m.period_start && m.period_end && m.period_start !== m.period_end
        ? `${m.period_start} to ${m.period_end}` : m.period_start ?? m.period_end ?? "Not stated";
      const geography = m.geo_types.map((g) => catalog.geoLabels[g] ?? g).join(", ") || "Not stated";
      const link = `<a href="${catalog.commonsPath}?measure=${encodeURIComponent(m.id)}">${html(m.label)}</a>`;
      return { geography, period, link, n: m.n };
    });
    // Put a repeated geography and time window in the group heading once.
    // They describe the measures shown on this page, including partial source pages.
    const first = entries[0]!;
    const commonScope = entries.length >= 2 && entries.every((e) => e.geography === first.geography && e.period === first.period);
    const sameCount = entries.every((e) => e.n === first.n);
    const scope = commonScope ? [
      first.geography,
      first.period === "Not stated" ? `${periodName} not stated` : `${periodName} ${first.period}`,
      sameCount ? `${count(first.n)} ${first.n === 1 ? "row" : "rows"} per measure` : "",
    ].filter(Boolean).join(" · ") : "";
    const results = commonScope
      ? `<ul class="catalog-measure-index">${entries.map((e) => `<li>${e.link}${sameCount ? "" : `<small>${count(e.n)} ${e.n === 1 ? "row" : "rows"}</small>`}</li>`).join("")}</ul>`
      : `<table aria-label="${html(measures[0]!.dataset_title)} measures"><thead><tr><th scope="col">Measure</th><th scope="col">Geography</th><th scope="col">${periodName}</th><th scope="col" class="catalog-row-count">Rows</th></tr></thead>
        <tbody>${entries.map((e) => `<tr><th scope="row">${e.link}</th><td data-label="Geography">${html(e.geography)}</td><td data-label="${periodName}">${html(e.period)}</td>
          <td data-label="Rows" class="catalog-row-count">${count(e.n)}</td></tr>`).join("")}</tbody></table>`;
    return `<section class="catalog-source">
      <header><h3>${html(measures[0]!.dataset_title)}</h3><p>${html(subtitle)}${subtitle ? " · " : ""}<a href="${html(regionalDataPath(id))}">Dataset details</a></p></header>
      ${scope ? `<p class="catalog-common-scope">${html(scope)}</p>` : ""}${results}</section>`;
  }).join("");
}

export function measureCatalog(catalog: Catalog) {
  const { found, list, searchForm, api, datasetLink, commonsPath } = catalog;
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
  const selectedId = catalog.params.get("dataset");
  const selected = selectedId ? list.find((d) => d.id === selectedId) : null;
  const selectedFilters = [
    catalog.params.get("q"), catalog.params.get("topic"),
    catalog.geoLabels[catalog.params.get("geo_type") ?? ""] ?? catalog.params.get("geo_type"),
    selected?.title ?? selectedId,
  ].filter(Boolean);
  return {
    status: 200, title: "Explore measures",
    content: `<div class="measure-catalog"><p class="record-kind"><a href="${commonsPath}">Regional data commons</a></p>
      <h1>Explore measures</h1>${searchForm}
      <div class="catalog-layout"><div class="catalog-results">
        <header class="catalog-tally"><h2>${title}</h2>${range ? `<span>Showing ${range}</span>` : ""}</header>
        ${catalog.filtered ? `<p class="catalog-selection">${html(selectedFilters.join(" · "))} <a href="${reset}">Clear filters</a></p>` : ""}
        ${measures.length ? measureGroups(catalog) : empty}${pager}
      </div>${topicPlot(catalog)}</div>
      <details class="catalog-directory"><summary>Browse all ${count(list.length)} datasets</summary>
      <ul>${list.map((d) => `<li><span>${datasetLink(d)} <small>${html(d.publisher)} · <a href="${html(regionalDataPath(d.id))}">Dataset details</a></small></span>
        <span>${count(d.row_count)} ${d.kind === "places" ? "sites" : "values"}</span></li>`).join("")}</ul></details>
      <details class="catalog-directory"><summary>API access</summary>${api}</details>
    </div>`,
  };
}
