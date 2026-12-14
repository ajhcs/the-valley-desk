import { externalLink, html } from "../ingest/public-directory-ui";
import { countyMap } from "./commons-charts";
import type { CommonsDb } from "./commons";
import { loadCountyComparisons } from "./commons-comparisons";
import { recordTrackLabel } from "./commons-records-view";
import { missingReviewedSchema, reviewSources } from "./commons-records";

const commons = "/discover/data";
const count = (value: number) => value.toLocaleString("en-US");

type Sources = Awaited<ReturnType<typeof reviewSources>>["sources"];

/** The original Commons can be served before the optional reviewed-record schema is installed. */
export async function overviewSources(db: CommonsDb): Promise<Sources> {
  try {
    return (await reviewSources(db)).sources;
  } catch (err) {
    if (missingReviewedSchema(err)) return [];
    throw err;
  }
}

export async function countyFeature(db: CommonsDb, params: URLSearchParams, sources: Sources, subjects = "") {
  if (!sources.some((s) => s.track === "business-economy")) return "";
  const result = await loadCountyComparisons(db, params.get("compare"), params.get("year"));
  if (!result) return params.get("compare") || params.get("year")
    ? `<p class="data-notice">This county comparison is unavailable. <a href="${commons}">See available comparisons</a>.</p>` : "";
  const { counties, selected, source, formatValue } = result;
  const max = Math.max(1, ...counties.map((c) => c.value ?? 0));
  const reported = counties.filter((c) => c.value !== null).length;
  const available = counties.filter((c) => c.value !== null);
  const reference = available.find((c) => c.fips === params.get("reference")) ?? available[0];
  const peerFor = (fips: string) => reference?.fips === fips ? available.find((c) => c.fips !== fips) : reference;
  const focusUrl = (fips: string) => {
    const query = new URLSearchParams({ view: "comparisons", compare: selected.slug, year: result.year, left: fips });
    const peer = peerFor(fips);
    if (peer) query.set("right", peer.fips);
    return commons + "?" + query;
  };
  const explore = `${commons}?${new URLSearchParams({ view: "explore", a: "series:" + selected.slug, subject: "money", period: result.year })}`;
  const map = countyMap(counties.map((c) => ({ ...c, href: focusUrl(c.fips) })), { name: selected.title + " by county, " + result.year, format: formatValue });
  const options = result.presets.map((p) => {
    const query = new URLSearchParams({ compare: p.slug });
    if (reference && params.has("reference")) query.set("reference", reference.fips);
    if (params.has("year") && p.years.includes(result.year)) query.set("year", result.year);
    return `<a href="${commons}?${html(query.toString())}"${selected.slug === p.slug ? ' aria-current="true"' : ""}>${html(p.label)}</a>`;
  });
  return `<section class="commons-feature" aria-labelledby="county-figure-title">
    <div class="commons-feature-inner">
      <p class="commons-kicker">County comparison</p><header class="commons-feature-head"><div><h2 id="county-figure-title">${html(selected.title)}</h2>
        <p>${html(result.periodLabel)} · ${externalLink(source.url, source.publisher) || html(source.publisher)}${reported < counties.length ? ` · ${reported} of ${counties.length} counties reporting` : ""}</p></div>
      </header>
      <details class="commons-change"><summary>Change measure</summary>
        <nav class="commons-presets" aria-label="County comparison presets">${options.join("")}</nav>${subjects}
      </details>
      ${map ? `<fieldset class="commons-layout-choice"><legend class="sr-only">County chart display</legend>
        <label><input type="radio" name="county-display" value="ranking" checked>Ranking</label>
        <label><input type="radio" name="county-display" value="map">Map</label></fieldset>` : ""}
      ${reference && available.length > 1 ? `<details class="commons-reference">
        <summary>Choose a county to compare with <strong>${html(reference.name)}</strong>. <span>Change</span></summary>
        <form action="${commons}#county-figure-title" method="get">
          <input type="hidden" name="compare" value="${html(selected.slug)}"><input type="hidden" name="year" value="${html(result.year)}">
          <label>Reference county <select name="reference">${available.map((c) => `<option value="${c.fips}"${reference.fips === c.fips ? " selected" : ""}>${html(c.name)}</option>`).join("")}</select></label>
          <button type="submit">Apply</button>
        </form>
      </details>` : ""}
      <div class="commons-figure${map ? "" : " without-map"}">${map}
      <div class="commons-ranking"><div class="commons-rank-head"><span>County</span><span>${html(selected.unit)}</span></div>
        <ol aria-label="${html(selected.title)} by county">${counties.map((c) => {
          const bar = c.value === null ? "" : `<svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect width="${100 * c.value / max}" height="8"/></svg>`;
          const peer = peerFor(c.fips);
          return `<li><a href="${html(focusUrl(c.fips))}" data-county="${c.fips}" aria-label="Compare ${html(c.name)} County, ${c.value === null ? html(c.status) : html(formatValue(c.value))}${peer ? " with " + html(peer.name) : ""}"><span>${html(c.name)}</span><span class="commons-rank-bar">${bar}</span><strong>${c.value === null ? html(c.status.replaceAll("-", " ")) : html(formatValue(c.value))}</strong></a></li>`;
        }).join("")}</ol>
      </div></div>
      <nav class="commons-tools" aria-label="County comparisons">
        <a href="${html(explore)}">Explore all nine counties</a>
        <a href="${html(focusUrl(available.find((c) => c.fips !== reference?.fips)?.fips ?? counties[0]!.fips))}">Compare two counties</a>
      </nav>
    </div></section>`;
}

/** Rows for the hospital door: each reviewed hospital view that has data behind it. */
export function hospitalLinks(sources: Sources, hasCostReports: boolean, hasRateSchedules: boolean) {
  const links: [string, string][] = [];
  if (sources.some((s) => s.track === "health-measures" && s.source_id === "cms-hospital-hai-2026-11")) links.push(["?view=infections", "Hospital infections"]);
  if (hasCostReports) links.push(["?view=finances#facilities", "Hospital cost reports"]);
  if (hasRateSchedules) links.push(["?view=rate-schedules", "Inpatient rate schedules"]);
  if (sources.some((s) => s.track.startsWith("hospital-"))) links.push(["?view=hospitals", "Hospital reporting"]);
  return links.map(([query, name]) => `<li><a href="${commons}${html(query)}">${html(name)}</a></li>`).join("");
}

/** The source-record door: reviewed records counted by track, largest first. */
export function recordsDoor(sources: Sources) {
  if (!sources.length) return "";
  const tracks = new Map<string, number>();
  for (const source of sources) {
    const topic = source.track.startsWith("hospital-") ? "hospitals" : source.track;
    tracks.set(topic, (tracks.get(topic) ?? 0) + source.row_count);
  }
  const rows = [...tracks].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = sources.reduce((n, s) => n + s.row_count, 0);
  return `<li id="records"><h2 id="source-record-title"><a href="${commons}?view=records">Source records</a></h2>
    <h3>Records by subject</h3>
    <ul class="data-door-rows">${rows.slice(0, 6).map(([key, n]) => `<li><a href="${commons}?${key === "hospitals" ? "view=hospitals" : "view=records&amp;track=" + encodeURIComponent(key)}">${key === "hospitals" ? "Hospital reporting" : html(recordTrackLabel(key))}</a><b>${count(n)}</b></li>`).join("")}</ul>
    <p class="data-door-more"><a href="${commons}?view=records">All ${count(total)} records from ${count(sources.length)} sources</a></p></li>`;
}
