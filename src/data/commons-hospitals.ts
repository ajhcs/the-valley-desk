import { count, externalLink, html } from "../ingest/public-directory-ui";
import type { CommonsDb, DatasetRow } from "./commons";
import { countyFull, countyNames, QueryError } from "./commons-query";
import { hasPublishedRateSchedules } from "./commons-rate-schedules";
import { hospitalDisclosureTrack, hospitalRecordFilter, missingReviewedSchema, reviewedRecords, reviewSources, type SourceRow } from "./commons-records";
import { hospitalClosedLabel, hospitalDisplayName } from "./hospital-names";
import { listingItem, recordDetail, recordTitle, sourceCredit, sourceLabel } from "./commons-records-view";

const base = "/discover/data";
const isStarSource = (s: SourceRow) => s.track.startsWith("hospital-quality") && s.source_id.startsWith("cms-hospital-overall-stars-");
const starFamily = (source: SourceRow) => source.source_id.replace(/-linked$/, "");
function latestStarSources(sources: SourceRow[]) {
  const all = sources.filter(isStarSource).sort((a,b) => starFamily(b).localeCompare(starFamily(a)) || a.source_id.localeCompare(b.source_id));
  return all.filter((s) => starFamily(s) === starFamily(all[0]!));
}
const sourceKey = (source: SourceRow) => source.track + ":" + source.source_id;
const scope = (source: SourceRow) => source.track.startsWith("hospital-") || source.track === "healthcare-finance"
  || (source.track === "health-measures" && source.source_id === "cms-hospital-hai-2026-11")
  || (source.track === "drug-pricing-340b" && source.source_id === "hrsa-340b-hospitals")
  || source.track === "drug-pricing-340b-remedy" || source.track === hospitalDisclosureTrack || source.track === "drug-pricing-340b-dsh";
const categories = [
  ["hospital-quality", "Quality and patient experience"],
  ["hospital-capacity", "Beds, activity and staffing"],
  ["hospital-utilization", "Beds, utilization and state licensing"],
  ["hospital-energy", "Energy and water by property"],
  ["hospital-prices", "Hospital prices"],
  ["hospital-price-extracts", "Standardized hospital price extracts"],
  ["hospital-oversight", "Ownership and inspections"],
  ["hospital-workforce", "Payroll staffing, paid hours and workplace injuries"],
  ["hospital-community", "Community health needs and plans"],
  ["hospital-credit", "Financial disclosures and credit ratings"],
  ["hospital-pennsylvania", "Pennsylvania performance and finance"],
  ["hospital-safety-grades", "Safety grade lookup"],
] as const;

function category(source: SourceRow) {
  if (source.track === "healthcare-finance") return "Financial filings, compensation and bonds";
  if (source.track === "health-measures") return "Quality and patient experience";
  if (source.track.startsWith("drug-pricing-340b")) return "340B drug pricing program";
  return categories.find(([track]) => source.track === track || source.track.startsWith(track + "-"))?.[1] ?? "Other hospital reporting";
}
function url(source = "", county = "", facility = "", after = "", id = "", measure = "") {
  const params = new URLSearchParams({ view: "hospitals" });
  for (const [key, value] of Object.entries({ source, county, facility, after, id, measure_id: measure })) if (value) params.set(key, value);
  return base + "?" + params;
}

function companionLinks(datasets: DatasetRow[], sources: SourceRow[], county: string, hasRateSchedules: boolean) {
  const ids = new Set(datasets.map((dataset) => dataset.id));
  const links: [string, string][] = [
    ["Coverage by county and hospital site", "?view=hospital-coverage" + (county ? "&county=" + county : "")],
    ["Full hospital price files", "?view=prices" + (county ? "&county=" + county : "")],
    ["Institutional history", "?view=history" + (county ? "&county=" + county : "")],
  ];
  if (hasRateSchedules && (!county || county === "42101")) links.push(["Inpatient rate schedules", "?view=rate-schedules"]);
  const stars = latestStarSources(sources)[0];
  if (stars) links.push(["Overall hospital stars", url(sourceKey(stars), county).slice(base.length)]);
  if (sources.some((s) => s.source_id === "cms-hospital-hai-2026-11")) {
    links.push(["Hospital infection comparisons", "?view=infections" + (county ? "&county=" + county : "")]);
  }
  if (ids.has("regional:cms-hospital-readmissions-2026-11")) {
    links.push(["30-day readmissions", "?view=measures&dataset=regional%3Acms-hospital-readmissions-2026-11"]);
  }
  if (ids.has("regional:irs-990-hospital-filings") || [...ids].some((id) => id.startsWith("regional:cms-hospital-cost-report-"))) {
    links.push(["Hospital finances", "?view=finances" + (county ? "&cms_county=" + county : "")]);
  }
  for (const [id, name, state] of [["regional:pa-hospitals-2025", "PA hospital sites", "42"], ["regional:nj-acute-care-facilities", "NJ licensed facilities", "34"]]) {
    if (county && !county.startsWith(state)) continue;
    if (ids.has(id)) links.push([name, "?places=" + encodeURIComponent(id) + (county ? "&county=" + encodeURIComponent(countyNames[county]!) : "")]);
  }
  const lookup = sources.find((s) => s.source_id === "leapfrog-hospital-safety-grade-lookup");
  const leapfrog = lookup ? externalLink(lookup.url, "Look up a grade at Leapfrog") : "";
  return links.length || leapfrog ? `<nav class="commons-shortcuts" aria-label="Related hospital data">${links.map(([label, path]) => `<a href="${html(base + path)}">${html(label)}</a>`).join("")}${leapfrog}</nav>` : "";
}

type Facility = { id: string; name: string; county: string | null };

async function hospitalSources(db: CommonsDb) {
  try {
    return (await reviewSources(db)).sources.filter(scope).sort((a, b) => category(a).localeCompare(category(b)) || sourceLabel(a).localeCompare(sourceLabel(b)));
  } catch (error) {
    if (!missingReviewedSchema(error)) throw error;
    return [];
  }
}

type RosterSite = { id: string; name: string; city: string | null; county_fips: string; in_hospital_denominator: number };
async function roster(db: CommonsDb, county: string) {
  try {
    const statement = db.prepare(`SELECT id,name,city,county_fips,in_hospital_denominator FROM hospital_coverage_sites
      ${county ? "WHERE county_fips=?" : ""} ORDER BY name COLLATE NOCASE,id`);
    return (await (county ? statement.bind(county) : statement).all<RosterSite>()).results;
  } catch (error) {
    if (error instanceof Error && /no such table: (?:main\.)?hospital_coverage_sites\b/.test(error.message)) return [];
    throw error;
  }
}

export async function hospitalIndexView(db: CommonsDb, params: URLSearchParams, datasets: DatasetRow[]) {
  const county = params.get("county") || "", search = (params.get("q") || "").trim();
  if (county && !Object.hasOwn(countyNames, county)) throw new QueryError("Select one of the nine regional counties.");
  if (search.length > 160) throw new QueryError("Use up to 160 characters to search for a facility.");
  const [sites, sources] = await Promise.all([roster(db, county), hospitalSources(db)]);
  const terms = search.toLowerCase().split(/\s+/);
  const matching = sites.filter((s) => {
    const text = [s.name, s.city, countyNames[s.county_fips], s.id].join(" ").toLowerCase();
    return terms.every((part) => text.includes(part));
  });
  const options = Object.entries(countyNames).sort((a,b) => a[1].localeCompare(b[1])).map(([id, name]) =>
    `<option value="${id}"${id === county ? " selected" : ""}>${html(name)}</option>`).join("");
  const result = county || params.has("q") ? `<section id="facility-results">
    <h2>${count(matching.length)} ${matching.length === 1 ? "matching site" : "matching sites"}</h2>
    ${matching.length ? `<ul class="hospital-hits">${matching.map((s) => {
      const target = new URLSearchParams({ view: "hospital-coverage", county: s.county_fips, site: s.id });
      return `<li><a href="${base}?${html(target.toString())}#site-checklist">${html(s.name)}</a>
        <small>${html([s.city, countyFull(s.county_fips)].filter(Boolean).join(" · "))} · ${s.in_hospital_denominator ? "Inpatient site" : "Outside the inpatient hospital count"}</small></li>`;
    }).join("")}</ul>` : "<p>Try a shorter name or search across all counties.</p>"}
    <a href="${base}?view=hospital-sites">Clear search</a></section>` : "";
  const related = companionLinks(datasets, sources, county, await hasPublishedRateSchedules(db, sources));
  const inpatient = sites.filter((s) => s.in_hospital_denominator).length;
  return { status: 200, title: "Licensed hospital sites", content: `<div class="rr-view hospital-index">
    <h1>Licensed hospital sites</h1>
    <p><strong>${count(inpatient)} inpatient hospital ${inpatient === 1 ? "site" : "sites"}</strong> among ${count(sites.length)} roster ${sites.length === 1 ? "entry" : "entries"} ${county ? "in " + html(countyFull(county)) : "across nine counties"}.</p>
    <form class="hospital-picker" action="${base}" method="get">
      <input type="hidden" name="view" value="hospital-sites">
      <label>Facility name or city<input type="search" name="q" maxlength="160" value="${html(search)}" list="hospital-names"></label>
      <datalist id="hospital-names">${sites.map((s) => `<option value="${html(s.name)}"></option>`).join("")}</datalist>
      <label>County<select name="county"><option value="">All counties</option>${options}</select></label>
      <button class="button primary">Find facilities</button>
    </form>${result}
    <details class="commons-disclosure"><summary>Compare hospitals</summary>${related}
    <p><a href="${base}?view=hospitals">Browse hospital reporting</a> for records on staffing, licensing, ownership and other topics.</p></details>
  </div>` };
}

async function facilities(db: CommonsDb, sources: SourceRow[]): Promise<Facility[]> {
  if (!sources.length) return [];
  // One row per CMS facility, including those with an unavailable overall rating.
  const { results } = await db.prepare(`SELECT r.subject_id AS id, r.county_fips AS county,
      COALESCE(NULLIF(json_extract(r.fields,'$.facility_name_as_reported'),''),json_extract(r.fields,'$.roster_facility_name'),
        json_extract(r.fields,'$.opais_parent_name'),r.subject_id) AS name
    FROM commons_records r JOIN commons_sources s USING (track,source_id)
    WHERE s.active=1 AND r.source_id IN (${sources.map(() => "?").join(",")}) GROUP BY r.subject_id ORDER BY name COLLATE NOCASE,id`)
    .bind(...sources.map((s) => s.source_id)).all<Facility>();
  return results;
}

async function disclosureFacilities(db: CommonsDb): Promise<Facility[]> {
  const { results } = await db.prepare(`SELECT DISTINCT
      json_extract(link.value,'$.facility_id') AS id, json_extract(link.value,'$.name') AS name,
      json_extract(link.value,'$.county_fips') AS county
    FROM commons_records r JOIN commons_sources s USING (track,source_id), json_each(r.fields,'$.hospital_links') link
    WHERE s.active=1 AND r.track=? AND json_type(link.value,'$.facility_id')='text'
    ORDER BY name COLLATE NOCASE,id`).bind(hospitalDisclosureTrack).all<Facility>();
  return results;
}
function byCategory(sources: SourceRow[]) {
  const groups = new Map<string, SourceRow[]>();
  for (const source of sources) {
    const name = category(source);
    const group = groups.get(name) ?? [];
    group.push(source);
    groups.set(name, group);
  }
  return groups;
}

type Measure = { id: string; label: string };
async function qualityMeasures(db: CommonsDb, source: SourceRow) {
  const { results } = await db.prepare(`SELECT DISTINCT json_extract(r.fields,'$.measure_id') AS id,
      json_extract(r.fields,'$.measure_label') AS label
    FROM commons_records r JOIN commons_sources s USING (track,source_id)
    WHERE s.active=1 AND r.track=? AND r.source_id=? AND json_type(r.fields,'$.measure_id')='text'
    ORDER BY label,id`).bind(source.track, source.source_id).all<Measure>();
  return results;
}

const option = (value: string, label: string, current: string) => `<option value="${html(value)}"${value === current ? " selected" : ""}>${html(label)}</option>`;
function filters(sources: SourceRow[], selected: string, county: string, facilities: Facility[], facility: string, measures: Measure[], measure: string) {
  const groups = byCategory(sources);
  const counties = Object.entries(countyNames).sort((a, b) => a[1].localeCompare(b[1]));
  // One reviewed name per Medicare number; a closed hospital says so in the list.
  const shown = (f: Facility): Facility => ({ ...f, name: (hospitalDisplayName(f.id) ?? f.name) + (hospitalClosedLabel(f.id) ? " (closed)" : "") });
  const displayed = [...new Map(facilities.filter((f) => !county || f.county === county || f.id === facility)
    .map((f) => [f.id, shown(f)])).values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return `<form class="rr-form hr-form" action="${base}" method="get"><input type="hidden" name="view" value="hospitals">
    <label><span id="hr-county">County</span><select aria-labelledby="hr-county" name="county">${option("", "All counties", county)}${counties.map(([code, name]) => option(code, name, county)).join("")}</select></label>
    <label><span id="hr-source">Reporting source</span><select aria-labelledby="hr-source" name="source">${option("", "All hospital sources", selected)}${[...groups].map(([name, group]) => `<optgroup label="${html(name)}">${group.map((s) => option(sourceKey(s), sourceLabel(s), selected)).join("")}</optgroup>`).join("")}</select></label>
    ${facilities.length ? `<label><span id="hr-facility">Medicare facility</span><select aria-labelledby="hr-facility" name="facility">${option("", "All reporting entities", facility)}${displayed.map((f) => option(f.id, f.name + " · " + f.id.replace(/^facility:/, ""), facility)).join("")}</select></label>` : ""}
    <button class="button primary" type="submit">Apply filters</button></form>
    ${measures.length > 1 ? `<form class="rr-form hr-measure" action="${base}" method="get"><input type="hidden" name="view" value="hospitals"><input type="hidden" name="source" value="${html(selected)}">
      ${county ? `<input type="hidden" name="county" value="${html(county)}">` : ""}${facility ? `<input type="hidden" name="facility" value="${html(facility)}">` : ""}
      <label><span id="hr-measure_id">Quality measure</span><select aria-labelledby="hr-measure_id" name="measure_id">${option("", "All measures in this source", measure)}${measures.map((m) => option(m.id, m.label || m.id, measure)).join("")}</select></label>
      <button class="button" type="submit">Show measure</button></form>` : ""}`;
}

async function sourceCounts(db: CommonsDb, sources: SourceRow[], county: string, facility: string) {
  if (!county && !facility) return new Map(sources.map((s) => [sourceKey(s), s.row_count]));
  const { where, args } = hospitalRecordFilter(county, facility);
  const { results } = await db.prepare(`SELECT r.track,r.source_id,COUNT(*) AS n FROM commons_records r
    JOIN commons_sources s USING (track,source_id) WHERE s.active=1 AND ${where}
    GROUP BY r.track,r.source_id`).bind(...args).all<{ track: string; source_id: string; n: number }>();
  return new Map(results.map((row) => [row.track + ":" + row.source_id, row.n]));
}

export async function hospitalReportingView(db: CommonsDb, params: URLSearchParams, datasets: DatasetRow[]) {
  const county = params.get("county") || "", selected = params.get("source") || "", facility = params.get("facility") || "";
  const id = params.get("id") || "", after = params.get("after") || "", measure = params.get("measure_id") || "";
  if (county && !Object.hasOwn(countyNames, county)) throw new QueryError("Select one of the nine regional counties.");
  const sources = await hospitalSources(db);
  const source = sources.find((s) => sourceKey(s) === selected);
  const missing = { status: 404, title: "Hospital record unavailable", content: `<h1>Hospital record unavailable</h1><p><a href="${url()}">Browse hospital reporting</a></p>` };
  if ((selected && !source) || (id && !source)) return missing;
  const stars = latestStarSources(sources);
  const facilitySources = source?.track === "drug-pricing-340b-remedy" || source?.track === "drug-pricing-340b-dsh" ? [source] : stars;
  const [directFacilities, linkedFacilities, measures] = await Promise.all([
    facilities(db, facilitySources),
    (!source || source.track === hospitalDisclosureTrack) && sources.some((s) => s.track === hospitalDisclosureTrack)
      ? disclosureFacilities(db) : [],
    source?.track.startsWith("hospital-quality") && !isStarSource(source) ? qualityMeasures(db, source) : [],
  ]);
  const hospitals = [...linkedFacilities, ...directFacilities];
  if (measure && !measures.some((m) => m.id === measure)) return missing;
  if (facility && !hospitals.some((f) => f.id === facility)) return missing;
  const query = new URLSearchParams();
  if (source) { query.set("source_id", source.source_id); query.set("track", source.track); }
  if (county) query.set("county_fips", county);
  if (facility) query.set("subject_id", facility);
  if ((county || facility) && source?.track === hospitalDisclosureTrack) query.set("hospital_links", "1");
  if (measure) query.set("measure_id", measure);
  if (id && source) {
    query.set("id", id);
    query.set("size", "1");
    const page = await reviewedRecords(db, query);
    return page.records.length ? recordDetail(page.records[0]!, page.sources[0]!, { id }, {
      label: "Hospital reporting results", href: url(selected, county, facility, after, "", measure),
    }) : missing;
  }
  const title = "Hospital reporting";
  const header = `<h1>${title}</h1>`;
  // Link the schedule view only while its exact source revision is published.
  const related = companionLinks(datasets, sources, county, await hasPublishedRateSchedules(db, sources));
  const form = filters(sources, selected, county, hospitals, facility, measures, measure);
  const reset = `<a href="${html(url())}">Clear filters</a>`;
  const caption = facility ? "Only records linked to the selected Medicare facility ID are included."
    : county ? "Records with a published or verified connection to this county. Multi-county records without a county assignment appear under All counties."
    : "Coverage follows each filing. A record can describe a hospital, property, employer, filing organization, or bond issue.";
  let results: string;
  if (source) {
    // The full star release fits on one page. All larger source files use the API cursor.
    query.set("size", isStarSource(source) ? "200" : "20");
    if (after) query.set("after", after);
    const page = await reviewedRecords(db, query);
    if (isStarSource(source)) page.records.sort((a, b) => recordTitle(a).localeCompare(recordTitle(b)));
    const endpoint = "/api/data/v1/records?" + query;
    const numeric = datasets.find((d) => d.kind === "observations" && d.id === "regional:" + source.source_id);
    const measureLink = numeric ? `<a href="${base}?view=measures&amp;dataset=${encodeURIComponent(numeric.id)}">Explore measures</a> · ` : "";
    const section = `<div class="rr-heading"><h2>${html(sourceLabel(source))}</h2><span>${measureLink}<a href="${html(endpoint + "&format=csv")}">Page CSV</a> · <a href="${html(endpoint)}">Page JSON</a></span></div>`;
    results = `<section class="rr-listing">${section}<div class="rr-evidence">${sourceCredit(source)}</div>
      ${page.records.length ? `<ul class="rr-list">${page.records.map((row) => listingItem(row, {}, url(selected, county, facility, after, row.id, measure))).join("")}</ul>` : `<p>No records match these filters. ${reset}</p>`}
      ${after || page.next_after ? `<nav class="rr-paging" aria-label="Hospital record pages">${after ? `<a href="${html(url(selected, county, facility, "", "", measure))}">First page</a>` : ""}${page.next_after ? `<a href="${html(url(selected, county, facility, page.next_after, "", measure))}">Next records →</a>` : ""}</nav>` : ""}</section>`;
  } else {
    const counts = sources.length ? await sourceCounts(db, sources, county, facility) : new Map<string, number>();
    const matches = sources.filter((s) => counts.get(sourceKey(s)));
    const groups = byCategory(matches);
    results = matches.length ? `<div class="hr-sources">${[...groups].map(([name, group]) => `<section><h2>${html(name)}</h2>
      <ul>${group.map((s) => `<li><a href="${html(url(sourceKey(s), county, facility))}">${html(sourceLabel(s))}</a><span>${count(counts.get(sourceKey(s))!)} ${counts.get(sourceKey(s)) === 1 ? "record" : "records"} · ${html(s.publisher)}</span></li>`).join("")}</ul></section>`).join("")}</div>`
      : `<p>No hospital source records match this selection. ${reset}</p>`;
  }
  return { status: 200, title, content: `<div class="rr-view hospital-reporting">${header}${form}
    ${county || facility ? `<p class="rr-meta">${caption}</p>` : ""}
    <details class="figure-source"><summary>Related sources and tools</summary>
      ${county || facility ? "" : `<p class="rr-meta">${caption}</p>`}${related}
    </details>${results}</div>` };
}
