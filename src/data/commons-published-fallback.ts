import edition from "../../scripts/regional-data/answers/county-coverage/2025/edition.json" with { type: "json" };
import { html } from "../ingest/public-directory-ui";

// Only this independently published edition can stand in for a live measure.
// Never replay cached HTML, editorial records or a partially completed query.
export function publishedCounty(origin: string, params: URLSearchParams) {
  if (edition.corrections.length || !params.has("measure") || params.size > edition.counties.length + 3) return;
  for (const key of params.keys()) {
    if (!["measure", "period", "geo_type", "county"].includes(key) ||
        (key !== "county" && params.getAll(key).length !== 1)) return;
  }
  if (params.has("geo_type") && params.get("geo_type") !== "county") return;
  const id = params.get("measure");
  const item = edition.indicators.find(i => i.AgeAdjPrv.id === id || i.CrdPrv.id === id);
  if (!item || (params.has("period") && params.get("period") !== String(item.year))) return;
  const form = item.AgeAdjPrv.id === id ? "AgeAdjPrv" : "CrdPrv";
  const requested = params.getAll("county");
  const counties = requested.length ? requested.map(value =>
    edition.counties.find(c => c.fips === value || c.name === value)) : edition.counties;
  if (counties.includes(undefined) || new Set(counties).size !== counties.length) return;
  const rows = counties.map(county => {
    const c = county!;
    const values = item[form].values[edition.counties.indexOf(c)];
    const selection = new URLSearchParams({ indicator: item.code, form, county: c.fips });
    return { county: c.name, state: c.state, county_fips: c.fips,
      value: values?.[0] ?? null, low: values?.[1] ?? null, high: values?.[2] ?? null,
      url: origin + "/discover/data/answers/county-coverage/2025?" + selection + "#estimate" };
  });
  return { freshness: "snapshot", checked_at: new Date(edition.as_checked).toISOString(),
    release: edition.release, citation: edition.citation, notice: edition.notice,
    measure_id: item[form].id, label: item.label, form, survey_year: item.year,
    unit: "%", confidence_level: 0.95, rows };
}

// The normal query parser and planner have already validated this GET.
// Accept one equality per field or a single county list. Never widen a filter.
export function publishedObservations(origin: string, params: URLSearchParams, filters: unknown) {
  if (params.size !== 1 || !params.has("filters")) return;
  const root = filters as { op?: string; content?: unknown } | undefined;
  const nodes = root?.op === "and" && Array.isArray(root.content) ? root.content : [root];
  const selection = new URLSearchParams();
  for (const node of nodes) {
    const { field, value } = node?.content ?? {};
    const key = field === "measure_id" ? "measure" : field;
    if (!["measure_id", "county", "period", "geo_type"].includes(field) || selection.has(key)) return;
    if (node.op === "=" && typeof value === "string") selection.set(key, value);
    else if (node.op === "in" && key === "county" && Array.isArray(value) && value.length &&
             value.every(v => typeof v === "string")) {
      for (const county of value) selection.append(key, county);
    } else return;
  }
  return publishedCounty(origin, selection);
}

type Snapshot = NonNullable<ReturnType<typeof publishedCounty>>;
export function snapshotHeaders(s: Snapshot) {
  return { "cache-control": "no-store", "x-data-freshness": s.freshness,
    "x-data-checked-at": s.checked_at, "x-data-release": s.release };
}

export function snapshotPage(s: Snapshot) {
  const checked = s.checked_at.slice(0, 19).replace("T", " ") + " UTC";
  const form = s.form === "AgeAdjPrv" ? "Age-adjusted" : "Crude";
  const pct = (v: number) => v.toFixed(1) + "%";
  const rows = s.rows.map(r => `<tr><th scope="row"><a href="${html(r.url)}">${html(r.county)}, ${r.state}</a></th>${
    r.value == null || r.low == null || r.high == null ? '<td colspan="2">Unavailable</td>' :
      `<td>${pct(r.value)}</td><td>${pct(r.low)}–${pct(r.high)}</td>`}</tr>`).join("");
  return { title: s.label + " · Saved edition", content: `<h1>${html(s.label)}</h1>
    <p role="status"><strong>Live data unavailable.</strong> Showing the saved CDC PLACES 2025 edition, checked
      <time datetime="${s.checked_at}">${checked}</time>. Reload to try the live query again.</p>
    <p><a download href="/data-answers/county-coverage/2025/grid.csv">Download all 40 indicators for all nine counties (CSV)</a></p>
    ${s.rows.some(r => r.value == null) ? '<p>“Unavailable” means CDC published no estimate for that county in this edition. Leave the cell blank.</p>' : ""}
    <div class="table-scroll"><table class="data-table"><caption>${form} modeled prevalence · ${s.survey_year} survey</caption>
      <thead><tr><th scope="col">County</th><th scope="col">Estimate</th><th scope="col">95% confidence interval</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <p class="data-source">${html(s.citation)} ${html(s.notice)}</p>` };
}
