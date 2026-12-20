import { count, externalLink, html } from "../ingest/public-directory-ui";
import type { CommonsDb } from "./commons";
import { countyNames, QueryError, toCsv } from "./commons-query";
import { siteIdentity } from "./commons-hospital-identity";
import { siteHistory } from "./commons-history-view";

const base = "/discover/data", api = "/api/data/v1/hospital-coverage";
export const statuses = {
  matched: "Matched", lookup_only: "Lookup only", no_match: "No verified match",
  not_applicable: "Outside source scope", held: "Evidence unavailable",
};
type Status = keyof typeof statuses;
export const statusReasons: Record<Status, string> = {
  matched: "",
  lookup_only: "A publisher listing is linked. We have no qualifying result for this domain in the current collection.",
  no_match: "We could not verify a link between this site and a source record. A provider may report under another name or identifier.",
  not_applicable: "The source does not cover this type of site. We exclude it from this domain’s eligible count.",
  held: "The linked evidence is unavailable in the current release. We cannot count it until the source is available and verified.",
};
type Domain = { id: string; label: string };
type Source = { id: string; title: string; url: string; track: string | null; source_records: number | null };
type Match = { source_id: string | null; subject_id: string | null; scope: string; evidence_url: string; availability?: string; evidence_locator?: string; record_url?: string; record_locator?: string; display_name?: string; coverage_basis?: string; visibility_source_ids?: string[] };
type Cell = { status: Status; matches: Match[]; note?: string };
type Site = { id: string; name: string; state: string; county_fips: string; address: string | null;
  city: string | null; zip: string | null; facility_type: string | null; roster_url: string; roster_locator: string;
  site_kind: string; status: string; in_hospital_denominator: boolean; domains: Record<string, Cell> };
type Unmatched = Match & { domain: string; source_id: string; county_fips: string | null; display_name?: string; note: string };
export const priceLevels = {
  full_indexed: "Full file indexed with numeric prices", standardized_extract: "Standardized price extract", selected_codes_only: "Selected billing codes only",
  lookup_only: "Publisher lookup only", no_match: "No verified match", held: "Evidence unavailable", not_applicable: "Outside source scope",
};
type PriceLevel = keyof typeof priceLevels;
function priceLevel(cell: Cell): PriceLevel {
  if (cell.matches.some((m) => m.source_id === "hospital-price-corpus" && m.availability === "values")) return "full_indexed";
  if (cell.matches.some((m) => m.coverage_basis === "normalized_prices" && m.availability === "values")) return "standardized_extract";
  return cell.status === "matched" ? "selected_codes_only" : cell.status;
}
type Counts = Record<Status, number>;
const hasEvidence = (m: Match) => m.availability === "values" || m.availability === "document";
const emptyCounts = (): Counts => ({ matched: 0, lookup_only: 0, no_match: 0, not_applicable: 0, held: 0 });

function url(fields: Record<string, string> = {}, endpoint = false) {
  const p = endpoint ? new URLSearchParams() : new URLSearchParams({ view: "hospital-coverage" });
  for (const [k, v] of Object.entries(fields)) if (v) p.set(k, v);
  return (endpoint ? api : base) + (p.size ? "?" + p : "");
}

async function rows<T>(db: CommonsDb, sql: string, ...values: string[]) {
  const query = db.prepare(sql);
  return (await (values.length ? query.bind(...values) : query).all<T>()).results;
}

function selection(p: URLSearchParams) {
  const input = (p.get("county") || "").toLowerCase();
  const county = input && Object.keys(countyNames).find((id) => id === input || countyNames[id]!.toLowerCase() === input);
  if (input && !county) throw new QueryError("Unknown county. Select one of the nine regional counties.");
  const site = p.get("site") || "", domain = p.get("domain") || "";
  if (site.length > 160 || domain.length > 64) throw new QueryError("Invalid site or reporting domain.");
  return { county: county || "", site, domain };
}

export async function coverage(db: CommonsDb, p: URLSearchParams, includeUnmatched = true) {
  const { county, site, domain } = selection(p);
  const conditions: string[] = [], values: string[] = [];
  if (county) { conditions.push("county_fips=?"); values.push(county); }
  if (site) { conditions.push("id=?"); values.push(site); }
  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  // A wave-backed source must still be published at read time.
  const available = `FROM hospital_coverage_sources c LEFT JOIN commons_sources s
    ON s.track=c.track AND s.source_id=c.id
    LEFT JOIN datasets ds ON ds.id=c.id
    WHERE (c.track IS NULL OR s.active=1) AND (c.id NOT LIKE 'regional:%' OR
      (ds.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM commons_sources h WHERE h.source_id=substr(c.id,10) AND h.active=0)))`;
  const [catalog, published, countyTotals, rawSites] = await Promise.all([
    rows<Domain>(db, "SELECT id,label FROM hospital_coverage_domains ORDER BY position"),
    rows<Source>(db, "SELECT c.id,c.title,c.url,c.track,COALESCE(s.row_count,ds.row_count) AS source_records " + available + " ORDER BY c.title,c.id"),
    rows<{county_fips: string; sites: number; hospitals: number}>(db, "SELECT county_fips,COUNT(*) AS sites,SUM(in_hospital_denominator) AS hospitals FROM hospital_coverage_sites GROUP BY county_fips"),
    rows<Omit<Site,"domains" | "in_hospital_denominator"> & { domains: string; in_hospital_denominator: number }>(db, `SELECT * FROM hospital_coverage_sites ${where} ORDER BY name COLLATE NOCASE,id`, ...values),
  ]);
  if (domain && !catalog.some((d) => d.id === domain)) throw new QueryError("Unknown reporting domain.");
  const domains = domain ? catalog.filter((d) => d.id === domain) : catalog;
  const sources = new Map(published.map((s) => [s.id,s]));
  function isVisible(match: Match) {
    if (match.source_id && !sources.has(match.source_id)) return false;
    if (match.source_id === "hospital-price-corpus" || match.visibility_source_ids)
      return Boolean(match.visibility_source_ids?.some((id) => sources.has(id)));
    return true;
  }
  function publicMatch<T extends Match>(match: T): T {
    if (!match.visibility_source_ids) return match;
    return { ...match, visibility_source_ids: match.visibility_source_ids.filter((id) => sources.has(id)) };
  }
  const byDomain = domains.map((d) => ({ ...d, ...emptyCounts(), eligible_sites: 0, hospital_counts: emptyCounts(), eligible_hospitals: 0 }));
  const sourceSites = new Map<string, Set<string>>();
  const linkedSites = new Map<string, Set<string>>();
  function addSite(group: Map<string, Set<string>>, source: string, id: string) {
    const sites = group.get(source) ?? new Set<string>();
    sites.add(id);
    group.set(source, sites);
  }
  const hospitalIds = new Set(rawSites.filter((s) => s.in_hospital_denominator === 1).map((s) => s.id));
  const sites = rawSites.map((r) => {
    const cells = JSON.parse(r.domains) as Record<string, Cell>;
    const result = { ...r, in_hospital_denominator: hospitalIds.has(r.id), domains: {} as Record<string, Cell> };
    for (const totals of byDomain) {
      const cell = cells[totals.id]!;
      const matches = cell.matches.filter(isVisible).map(publicMatch);
      const anyHeld = matches.length < cell.matches.length;
      let status = cell.status;
      if (anyHeld) {
        if (!matches.length) status = "held";
        else if (matches.some(hasEvidence)) status = "matched";
        else if (matches.some((m) => m.availability === "not_applicable")) status = "not_applicable";
        else status = "lookup_only";
      }
      result.domains[totals.id] = { status, matches, ...(!anyHeld && cell.note ? { note: cell.note } : {}) };
      totals[status]++;
      if (result.in_hospital_denominator) {
        totals.hospital_counts[status]++;
        if (status !== "not_applicable") totals.eligible_hospitals++;
      }
      if (status !== "not_applicable") totals.eligible_sites++;
      for (const m of matches) {
        if (!m.source_id) continue;
        addSite(linkedSites, m.source_id, r.id);
        if (status === "matched" && hasEvidence(m)) addSite(sourceSites, m.source_id, r.id);
      }
    }
    return { ...result, price_coverage: result.domains.prices ? priceLevel(result.domains.prices) : null };
  });
  const unmatchedFilters = ["u.source_id IN (SELECT c.id " + available + ")"];
  const unmatchedValues = [];
  if (county) { unmatchedFilters.push("u.county_fips=?"); unmatchedValues.push(county); }
  if (domain) { unmatchedFilters.push("u.domain=?"); unmatchedValues.push(domain); }
  // Unlinked source entities have no verified site identity.
  const unmatched = site || !includeUnmatched ? [] : (await rows<{details: string}>(db,
    "SELECT u.details FROM hospital_coverage_unmatched u WHERE " + unmatchedFilters.join(" AND ") +
    " ORDER BY u.domain,u.source_id,u.subject_id", ...unmatchedValues)).map((r) => JSON.parse(r.details) as Unmatched).filter(isVisible).map(publicMatch);
  const unmatchedCounts = new Map<string, number>();
  for (const subject of unmatched) unmatchedCounts.set(subject.source_id, (unmatchedCounts.get(subject.source_id) ?? 0) + 1);
  const counties = Object.entries(countyNames).map(([fips, name]) => ({
    county_fips: fips, name, sites: countyTotals.find((c) => c.county_fips === fips)?.sites ?? 0,
    hospitals: countyTotals.find((c) => c.county_fips === fips)?.hospitals ?? 0,
  }));
  const priceCounts = { full_indexed: 0, standardized_extract: 0, selected_codes_only: 0, lookup_only: 0, no_match: 0, held: 0, not_applicable: 0 };
  for (const s of sites) if (s.in_hospital_denominator && s.price_coverage) priceCounts[s.price_coverage]++;
  return {
    inpatient_price_coverage: domains.some((d) => d.id === "prices") ? priceCounts : null,
    filters: { county, site, domain }, regional_sites: counties.reduce((sum,c) => sum + c.sites,0),
    regional_hospitals: counties.reduce((sum,c) => sum + c.hospitals,0), selected_hospitals: hospitalIds.size,
    selected_sites: sites.length, counties, domains: byDomain, sites, unmatched,
    sources: published.map((s) => ({ ...s, linked_sites: linkedSites.get(s.id)?.size ?? 0, matched_sites: sourceSites.get(s.id)?.size ?? 0, matched_hospitals: [...(sourceSites.get(s.id) ?? [])].filter((id) => hospitalIds.has(id)).length, unmatched_subjects: unmatchedCounts.get(s.id) ?? 0 })),
  };
}
type Matrix = Awaited<ReturnType<typeof coverage>>;
const csvColumns = ["row_type", "site_id", "site_name", "county_fips", "county", "address", "city", "zip", "site_kind", "site_status", "in_hospital_denominator", "roster_url", "roster_locator",
  "domain", "status", "price_coverage", "source_id", "source_title", "subject_id", "subject_name", "scope", "availability", "coverage_basis", "evidence_url", "evidence_locator", "record_url", "record_locator", "note"];

function csv(matrix: Matrix) {
  const result: Record<string, unknown>[] = [];
  const titles = new Map(matrix.sources.map((s) => [s.id,s.title]));
  for (const site of matrix.sites) {
    const identity = { row_type: "site_domain", site_id: site.id, site_name: site.name, county_fips: site.county_fips,
      county: countyNames[site.county_fips], address: site.address, city: site.city, zip: site.zip, site_kind: site.site_kind, site_status: site.status,
      in_hospital_denominator: site.in_hospital_denominator, roster_url: site.roster_url, roster_locator: site.roster_locator };
    for (const [domain,cell] of Object.entries(site.domains)) {
      const row = { ...identity, domain, status: cell.status, price_coverage: domain === "prices" ? site.price_coverage : undefined, note: cell.note };
      if (!cell.matches.length) result.push(row);
      for (const m of cell.matches) result.push({ ...row, ...m, subject_name: m.display_name, source_title: titles.get(m.source_id ?? "") });
    }
  }
  for (const m of matrix.unmatched) result.push({ ...m, row_type: "unmatched_subject", status: "no_match", subject_name: m.display_name,
    county: countyNames[m.county_fips ?? ""], source_title: titles.get(m.source_id) });
  return toCsv(result, csvColumns);
}

function siteCsv(matrix: Matrix) {
  const domainIds = matrix.domains.map((d) => d.id);
  const columns = ["site_id","site_name","county_fips","county","state","site_url","roster_url","price_coverage",...domainIds];
  return toCsv(matrix.sites.filter((s) => s.in_hospital_denominator).map((s) => ({
    site_id:s.id, site_name:s.name, county_fips:s.county_fips, county:countyNames[s.county_fips], state:s.state,
    site_url:"https://thevalleydesk.org" + url({site:s.id}), roster_url:s.roster_url, price_coverage:s.price_coverage,
    ...Object.fromEntries(domainIds.map((id) => [id,s.domains[id]!.status])),
  })),columns);
}

export async function hospitalCoverageApi(db: CommonsDb, params: URLSearchParams) {
  const format = params.get("format") || "json";
  if (format !== "csv" && format !== "json") throw new QueryError("Choose JSON or CSV.");
  const layout = params.get("layout");
  if (layout && (layout !== "sites" || format !== "csv")) throw new QueryError("Use layout=sites with CSV for one row per inpatient hospital.");
  const matrix = await coverage(db, params);
  const headers = { "access-control-allow-origin": "*", "cache-control": "no-store" };
  if (matrix.filters.site && !matrix.sites.length)
    return Response.json({ error: "site_not_found", message: "No roster site has this id." }, { status: 404, headers });
  return format === "csv"
    ? new Response(layout === "sites" ? siteCsv(matrix) : csv(matrix), { headers: { ...headers, "content-type": "text/csv; charset=utf-8",
        "content-disposition": layout === "sites" ? 'attachment; filename="inpatient-hospital-sites.csv"' : 'attachment; filename="hospital-coverage.csv"'  } })
    : Response.json(matrix, { headers });
}

const link = (href: string, label: string) => `<a href="${html(href)}">${html(label)}</a>`;
const scopeName = (value: string) => value.replaceAll("_"," ");
function siteDetail(site: Matrix["sites"][number], matrix: Matrix) {
  const sources = new Map(matrix.sources.map((s) => [s.id,s]));
  const sections = matrix.domains.map((d) => {
    const cell = site.domains[d.id]!;
    const evidence = cell.matches.map((m) => {
      const source = sources.get(m.source_id || "");
      const query = new URLSearchParams({ source_id: m.source_id || "", subject_id: m.subject_id || "" });
      if (source?.track) query.set("track",source.track);
      let observations = "";
      if (m.source_id?.startsWith("regional:") && m.subject_id) {
        const isReturn = m.subject_id.startsWith("irs-return:");
        const conditions = [
          { op: "=", content: { field: "dataset_id", value: m.source_id } },
          { op: "=", content: { field: isReturn ? "other" : "geo_id", value: isReturn ? m.subject_id.slice("irs-return:".length) : m.subject_id } },
        ];
        observations = "/api/data/v1/observations?" + new URLSearchParams({filters:JSON.stringify({op:"and",content:conditions})});
      }
      const file = m.source_id === "hospital-price-corpus" && m.subject_id?.startsWith("price-file:")
        ? base + "?view=prices&file=" + encodeURIComponent(m.subject_id.slice("price-file:".length)) : "";
      return `<li>${externalLink(m.evidence_url,source?.title ?? "Publisher evidence")} · ${html(scopeName(m.scope))}${m.display_name ? " · " + html(m.display_name) : ""}${m.availability ? " · " + html(scopeName(m.availability)) : ""}${m.evidence_locator ? " · " + html(m.evidence_locator) : ""}${m.record_url && m.record_url !== m.evidence_url ? " · " + externalLink(m.record_url,"Publisher record") : ""}${m.record_locator && m.record_locator !== m.evidence_locator ? " · " + html(m.record_locator) : ""}${observations ? " · " + link(observations,"Source observations") : ""}${file ? " · " + link(file,"Explore price file") : ""}${source?.track && m.subject_id ? " · " + link(base + "?view=records&" + query,"View records") + " · " + link("/api/data/v1/records?" + query,"Source records") : ""}</li>`;
    });
    const status = d.id === "prices" && site.price_coverage ? priceLevels[site.price_coverage] : statuses[cell.status];
    return `<li data-coverage="${cell.status}"><h3>${html(d.label)}</h3><strong>${html(status)}</strong>
      ${statusReasons[cell.status] ? `<p>${html(statusReasons[cell.status])}</p>` : ""}
      ${cell.note ? `<p>${html(cell.note)}</p>` : ""}
      ${evidence.length ? `<details><summary>Evidence (${count(evidence.length)})</summary><ul>${evidence.join("")}</ul></details>` : ""}</li>`;
  }).join("");
  return `<h2>${html(site.name)}</h2><p>${html([site.address,site.city,site.state,site.zip].filter(Boolean).join(", "))} · ${html(site.id)} · ${externalLink(site.roster_url,"Facility source")} · ${html(site.roster_locator)}</p><p>${html(scopeName(site.site_kind))} · ${html(scopeName(site.status))} · ${site.in_hospital_denominator ? "Included in the inpatient hospital count" : "Outside the inpatient hospital count"}</p>
    <ul class="hospital-checklist" aria-label="Coverage by reporting domain">${sections}</ul>`;
}

export async function hospitalCoverageView(db: CommonsDb, params: URLSearchParams) {
  const { county, site, domain } = selection(params);
  // A site's checklist, identity and history come from separate tables, so they are read side by side.
  const [matrix, roster, identity, events] = await Promise.all([
    coverage(db, params),
    site ? rows<Pick<Site, "id" | "name" | "county_fips">>(db,
      `SELECT id,name,county_fips FROM hospital_coverage_sites ${county ? "WHERE county_fips=?" : ""} ORDER BY name COLLATE NOCASE,id`,
      ...(county ? [county] : [])) : undefined,
    site ? siteIdentity(db, site) : "",
    site ? siteHistory(db, site) : "",
  ]);
  const title = "Hospital site coverage";
  if (site && !matrix.sites.length) return {status:404,title,content:`<h1>Site not found</h1><p>${link(url({county}),"Hospital site coverage")}</p>`};
  const countyName = county ? countyNames[county]! + " County" : "All nine counties";
  const filters = { county, site, domain };
  const countyLinks = matrix.counties.map((c) => link(url({ county: c.county_fips, domain }), c.name + " (" + count(c.hospitals) + ")"));
  const fullView = !county && !site && !domain;
  const choices = roster ?? matrix.sites;
  const picker = choices.length ? `<form class="hospital-picker" method="get" action="${base}#site-checklist">
    <input type="hidden" name="view" value="hospital-coverage">
    ${county ? `<input type="hidden" name="county" value="${county}">` : ""}
    ${domain ? `<input type="hidden" name="domain" value="${html(domain)}">` : ""}
    <label>Facility · ${html(countyName)}
      <select name="site" required><option value="">Choose a site</option>${choices.map((s) =>
        `<option value="${html(s.id)}"${site === s.id ? " selected" : ""}>${html(s.name)} · ${html(countyNames[s.county_fips]!)}</option>`).join("")}</select>
    </label><button class="button primary">View checklist</button></form>` : "";
  const navigation = `<h1>${title}</h1>
    <p>${count(matrix.regional_hospitals)} inpatient sites · ${count(matrix.regional_sites)} sites on the regional roster</p>
    <p>${link(base+"?"+new URLSearchParams({view:"coverage",unit:site && !matrix.sites[0]?.in_hospital_denominator ? "other" : "hospital",county,id:site}),"Check research coverage")}</p>
    ${picker}
    ${site ? "" : `<nav class="commons-shortcuts" aria-label="Coverage by county">${link(url({domain}),"All counties")}${countyLinks.join("")}</nav>`}
    <details class="rr-details"><summary>Download coverage data</summary>
      <p>${link(url({county,site,format:"csv",layout:"sites"},true),"Inpatient hospital CSV · one row per site")} · ${fullView ? "" : link(url({...filters,format:"csv"},true),"Download selected coverage CSV") + " · "}${link(url({format:"csv"},true),"Full matrix CSV including unmatched source entities")} · ${link(url(filters,true),"JSON")}</p>
    </details>`;
  if (site) return {status:200,title,content:`<div class="rr-view">${navigation}
    <section id="site-checklist"><p>${link(url({county,domain}) + "#sites","Back to sites")}${county ? " · " + link(url({domain}),"All counties") : ""}${domain ? " · " + link(url({county,site}) + "#site-checklist","Show all domains") : ""}</p>
    ${siteDetail(matrix.sites[0]!,matrix)}${identity}${events}</section></div>`};
  const columns = ["Matched sites", "Eligible sites", "Lookup only", "No verified match", "Outside scope", "Evidence unavailable"];
  const summary = matrix.domains.map((d) => {
    const { matched, lookup_only, no_match, not_applicable, held } = d.hospital_counts;
    const cells = [matched, d.eligible_hospitals, lookup_only, no_match, not_applicable, held];
    return `<tr><th scope="row">${link(url({county,domain:d.id}),d.label)}</th>${cells.map((n, i) =>
      `<td><span aria-hidden="true">${columns[i]}</span>${count(n)}</td>`).join("")}</tr>`;
  }).join("");
  const priceSummary = matrix.inpatient_price_coverage ? `<h3>Price coverage for inpatient sites</h3><p>Each site appears once, under the most complete available price data. A shared file can cover several sites.</p><dl class="coverage-price-counts">${(Object.entries(matrix.inpatient_price_coverage) as [PriceLevel,number][]).filter(([key,n]) => n || (key !== "held" && key !== "not_applicable")).map(([key,n]) => `<div><dt>${priceLevels[key]}</dt><dd>${count(n)}</dd></div>`).join("")}</dl><p>${link(base + "?view=prices","Explore full price files")}</p>` : "";
  // Each column adds the same form-encoded domain to every site link.
  const domainQueries = matrix.domains.map(({ id }) =>
    id ? "&amp;" + html(new URLSearchParams({ domain: id }).toString()) : "");
  const siteRows = matrix.sites.map((s) => {
    const siteHref = html(url({ county: s.county_fips, site: s.id }));
    const cells = matrix.domains.map((d, index) => {
      const label = d.id === "prices" && s.price_coverage ? priceLevels[s.price_coverage] : statuses[s.domains[d.id]!.status];
      return `<td><a href="${siteHref}${domainQueries[index]}">${html(label)}</a></td>`;
    }).join("");
    return `<tr><th scope="row"><a href="${siteHref}">${html(s.name)}</a><small>${html(scopeName(s.site_kind))} · ${html(scopeName(s.status))}</small></th><td>${html(countyNames[s.county_fips]!)}</td>${cells}</tr>`;
  }).join("");
  const sourceRows = matrix.sources.filter((s) => s.linked_sites || s.unmatched_subjects).map((s) =>
    `<tr><th scope="row">${externalLink(s.url,s.title)}</th><td>${count(s.matched_hospitals)}</td><td>${count(s.matched_sites)}</td><td>${count(s.linked_sites)}</td><td>${count(s.unmatched_subjects)}</td><td>${s.source_records === null ? "—" : count(s.source_records)}</td></tr>`).join("");
  const domains = matrix.domains.map((d) => `<th scope="col">${html(d.label)}</th>`).join("");
  const unmatchedPage = Number(params.get("unmatched_page") ?? 1);
  if (!Number.isSafeInteger(unmatchedPage) || unmatchedPage < 1) throw new QueryError("Invalid unmatched page.");
  const start = (unmatchedPage - 1) * 30, sourceNames = new Map(matrix.sources.map((s) => [s.id,s.title]));
  const unlinked = matrix.unmatched.slice(start,start+30).map((u) => `<tr><th scope="row">${externalLink(u.evidence_url,u.display_name || u.subject_id || u.source_id)}</th><td>${html(sourceNames.get(u.source_id) || u.source_id)}</td><td>${html(scopeName(u.scope))}</td><td>${html(u.note)}</td></tr>`).join("");
  const unmatchedNav = [unmatchedPage > 1 ? link(url({county,domain,unmatched_page:String(unmatchedPage-1)})+"#unmatched","Previous") : "",start + 30 < matrix.unmatched.length ? link(url({county,domain,unmatched_page:String(unmatchedPage+1)})+"#unmatched","Next") : ""].filter(Boolean).join(" · ");
  return {status:200,title,content:`<div class="rr-view">${navigation}<h2>${html(countyName)} · ${count(matrix.selected_hospitals)} inpatient hospital sites</h2>
    <details class="figure-source"><summary>What counts</summary>
      <p>Counts include inpatient sites without a verified match and exclude sites outside the domain’s scope. A match can cover a building, a Medicare provider or an organization serving several sites.</p>
      <p>The selection includes ${count(matrix.selected_sites)} roster sites.</p>
    </details>
    <div class="table-scroll"><table class="data-table domain-summary"><thead><tr><th scope="col">Domain</th>${columns.map(label => `<th scope="col">${label}</th>`).join("")}</tr></thead><tbody>${summary}</tbody></table></div>
    ${priceSummary}
    ${sourceRows ? `<details class="rr-details"><summary>Coverage by source</summary><p>Site and unmatched-entity counts follow the selection. Source record totals cover the entire published Commons source.</p><div class="table-scroll"><table class="data-table"><thead><tr><th scope="col">Source</th><th scope="col">Matched inpatient sites</th><th scope="col">All matched sites</th><th scope="col">Linked sites including lookups</th><th scope="col">Unmatched entities</th><th scope="col">All source records</th></tr></thead><tbody>${sourceRows}</tbody></table></div></details>` : ""}
    <h2 id="sites">Sites</h2>${domain ? link(url({county}),"Show all domains") : ""}
    <p id="coverage-scroll" class="rr-meta">Select a site for its checklist. Scroll sideways or use the arrow keys to compare reporting domains →</p>
    <div class="table-scroll coverage-grid" role="region" aria-label="Hospital site and reporting domain coverage" aria-describedby="coverage-scroll" tabindex="0"><table class="data-table"><thead><tr><th scope="col">Hospital site</th><th scope="col">County</th>${domains}</tr></thead><tbody>${siteRows}</tbody></table></div>
    <h2 id="unmatched">Unmatched source entities · ${count(matrix.unmatched.length)}</h2>
    <p>These source entities have no verified link to a roster site. County views include entities with that county identified.</p>
    ${unlinked ? `<div class="table-scroll"><table class="data-table"><thead><tr><th scope="col">Source entity</th><th scope="col">Source</th><th scope="col">Reporting unit</th><th scope="col">Reason</th></tr></thead><tbody>${unlinked}</tbody></table></div>${unmatchedNav}` : ""}</div>`};
}
