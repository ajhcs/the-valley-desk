import { count, externalLink, html, partialDate } from "../ingest/public-directory-ui";
import type { CommonsDb } from "./commons";
import { countyFull, countyNames, QueryError, toCsv } from "./commons-query";
import { siteIdentity } from "./commons-hospital-identity";
import { hospitalDefinitions } from "./commons-hospital-nav";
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

// A wave-backed source must still be published at read time.
const available = `FROM hospital_coverage_sources c LEFT JOIN commons_sources s
  ON s.track=c.track AND s.source_id=c.id
  LEFT JOIN datasets ds ON ds.id=c.id
  WHERE (c.track IS NULL OR s.active=1) AND (c.id NOT LIKE 'regional:%' OR
    (ds.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM commons_sources h WHERE h.source_id=substr(c.id,10) AND h.active=0)))`;

// Both coverage views must use the same publication checks and held-file handling.
async function visibleRoster(db: CommonsDb, { county, site, domain }: ReturnType<typeof selection>, inpatient?: boolean) {
  const conditions: string[] = [], values: string[] = [];
  if (county) { conditions.push("county_fips=?"); values.push(county); }
  if (site) { conditions.push("id=?"); values.push(site); }
  if (inpatient !== undefined) conditions.push(inpatient ? "in_hospital_denominator=1" : "in_hospital_denominator=0");
  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const [catalog, published, rawSites] = await Promise.all([
    rows<Domain>(db, "SELECT id,label FROM hospital_coverage_domains ORDER BY position"),
    rows<Source>(db, "SELECT c.id,c.title,c.url,c.track,COALESCE(s.row_count,ds.row_count) AS source_records " + available + " ORDER BY c.title,c.id"),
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
  const sites = rawSites.map((r) => {
    const cells = JSON.parse(r.domains) as Record<string, Cell>;
    const result = { ...r, in_hospital_denominator: r.in_hospital_denominator === 1, domains: {} as Record<string, Cell> };
    for (const { id } of domains) {
      const cell = cells[id]!;
      const matches = cell.matches.filter(isVisible).map(publicMatch);
      const anyHeld = matches.length < cell.matches.length;
      let status = cell.status;
      if (anyHeld) {
        if (!matches.length) status = "held";
        else if (matches.some(hasEvidence)) status = "matched";
        else if (matches.some((m) => m.availability === "not_applicable")) status = "not_applicable";
        else status = "lookup_only";
      }
      result.domains[id] = { status, matches, ...(!anyHeld && cell.note ? { note: cell.note } : {}) };
    }
    return { ...result, price_coverage: result.domains.prices ? priceLevel(result.domains.prices) : null };
  });
  return { domains, sites, sources: published, isVisible, publicMatch };
}

export async function researchRoster(db: CommonsDb, inpatient: boolean) {
  const { domains, sites, sources } = await visibleRoster(db, { county: "", site: "", domain: "" }, inpatient);
  return { domains, sites, sources };
}

export async function coverage(db: CommonsDb, p: URLSearchParams) {
  const filters = selection(p);
  const { county, site, domain } = filters;
  // Only a filtered checklist needs a separate query for region-wide denominators.
  const [{ domains, sites, sources: published, isVisible, publicMatch }, countyRows] = await Promise.all([
    visibleRoster(db, filters),
    county || site ? rows<{ county_fips: string; sites: number; hospitals: number }>(db,
      "SELECT county_fips,COUNT(*) AS sites,SUM(in_hospital_denominator) AS hospitals FROM hospital_coverage_sites GROUP BY county_fips") : undefined,
  ]);
  const countyTotals = new Map(countyRows?.map(c => [c.county_fips, c] as const));
  const byDomain = domains.map((d) => ({ ...d, ...emptyCounts(), eligible_sites: 0, hospital_counts: emptyCounts(), eligible_hospitals: 0 }));
  const sourceSites = new Map<string, Set<string>>();
  const linkedSites = new Map<string, Set<string>>();
  function addSite(group: Map<string, Set<string>>, source: string, id: string) {
    const sites = group.get(source) ?? new Set<string>();
    sites.add(id);
    group.set(source, sites);
  }
  const hospitalIds = new Set<string>();
  for (const r of sites) {
    if (r.in_hospital_denominator) hospitalIds.add(r.id);
    if (!countyRows) {
      const c = countyTotals.get(r.county_fips) ?? { county_fips: r.county_fips, sites: 0, hospitals: 0 };
      c.sites++;
      if (r.in_hospital_denominator) c.hospitals++;
      countyTotals.set(r.county_fips, c);
    }
    for (const totals of byDomain) {
      const { status, matches } = r.domains[totals.id]!;
      totals[status]++;
      if (r.in_hospital_denominator) {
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
  }
  const unmatchedFilters = ["u.source_id IN (SELECT c.id " + available + ")"];
  const unmatchedValues = [];
  if (county) { unmatchedFilters.push("u.county_fips=?"); unmatchedValues.push(county); }
  if (domain) { unmatchedFilters.push("u.domain=?"); unmatchedValues.push(domain); }
  // Unlinked source entities have no verified site identity.
  const unmatched = site ? [] : (await rows<{details: string}>(db,
    "SELECT u.details FROM hospital_coverage_unmatched u WHERE " + unmatchedFilters.join(" AND ") +
    " ORDER BY u.domain,u.source_id,u.subject_id", ...unmatchedValues)).map((r) => JSON.parse(r.details) as Unmatched).filter(isVisible).map(publicMatch);
  const unmatchedCounts = new Map<string, number>();
  for (const subject of unmatched) unmatchedCounts.set(subject.source_id, (unmatchedCounts.get(subject.source_id) ?? 0) + 1);
  const counties = Object.entries(countyNames).map(([fips, name]) => ({
    county_fips: fips, name, sites: countyTotals.get(fips)?.sites ?? 0,
    hospitals: countyTotals.get(fips)?.hospitals ?? 0,
  }));
  const priceCounts = { full_indexed: 0, standardized_extract: 0, selected_codes_only: 0, lookup_only: 0, no_match: 0, held: 0, not_applicable: 0 };
  for (const s of sites) if (s.in_hospital_denominator && s.price_coverage) priceCounts[s.price_coverage]++;
  return {
    inpatient_price_coverage: domains.some((d) => d.id === "prices") ? priceCounts : null,
    filters, regional_sites: counties.reduce((sum,c) => sum + c.sites,0),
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
const factTypes = {
  capacity: "hospital-capacity-evidence",
  finance: "hospital-finance-evidence",
  quality: "hospital-quality-evidence",
  prices: "hospital-price-evidence",
} as const;
const reportingScopes = {
  site: "Site",
  provider: "Provider reporting unit",
  organization: "Organization or program",
} as const;
type FactRecord = {
  id: string;
  source_id: string;
  record_type: string;
  period_start: string | null;
  period_end: string | null;
  source_url: string;
  source_locator: string;
  publisher: string;
  title: string;
  url: string;
  fields: string;
};
type FactFields = {
  measure: string;
  value: number;
  unit: string;
  reporting_scope: keyof typeof reportingScopes;
  notes: string;
  details?: Record<string, unknown>;
};
const factLimit = 120;
const archivedIndependence = "hospital-evidence-regional-ibx-tic-institutional-price-facts";

async function checklistFacts(db: CommonsDb, site: Matrix["sites"][number], matrix: Matrix) {
  const sources = new Set(matrix.sources.filter(s => s.track === "hospital-evidence").map(s => s.id));
  const matched = Object.entries(site.domains).flatMap(([domain, cell]) => {
    const kind = factTypes[domain as keyof typeof factTypes];
    if (!kind || cell.status !== "matched") return [];
    return cell.matches.flatMap(match => match.subject_id === site.id && match.availability === "values" &&
      match.source_id && sources.has(match.source_id) && Object.hasOwn(reportingScopes, match.scope)
      ? [{ id: match.source_id, type: kind, scope: match.scope }] : []);
  });
  if (!matched.length) return [];
  // The public matrix supplies the reviewed site, source and scope. Recheck the
  // source's active state in the same read as the facts so a hold wins immediately.
  return rows<FactRecord>(db, `SELECT r.id,r.source_id,r.record_type,r.period_start,r.period_end,r.source_url,r.source_locator,
      r.fields,s.publisher,s.title,s.url FROM commons_records r INDEXED BY commons_records_subject
    JOIN commons_sources s ON s.track=r.track AND s.source_id=r.source_id AND s.active=1
    WHERE r.subject_id=? AND r.track='hospital-evidence' AND r.subject_type='hospital-site' AND r.status='reported'
      AND json_type(r.fields,'$.value') IN ('integer','real')
      AND EXISTS (SELECT 1 FROM json_each(?) m
        WHERE json_extract(m.value,'$.id')=r.source_id AND json_extract(m.value,'$.type')=r.record_type
          AND json_extract(m.value,'$.scope')=json_extract(r.fields,'$.reporting_scope'))
    ORDER BY r.record_type,r.period_end DESC,r.source_id,r.id LIMIT ${factLimit + 1}`, site.id, JSON.stringify(matched));
}

const factNumber = new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 });
const factDollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 8 });
function factValue(value: number, unit: string) {
  const dollars = /^USD(?:\s+per |\/|$)/.test(unit);
  const amount = dollars ? factDollars.format(value) : factNumber.format(value) + (unit === "percent" ? "%" : "");
  const label = dollars ? unit.replace(/^USD(?:\s+per |\/)/, "per ").replace(/^USD$/, "") : unit === "percent" ? "" : unit;
  return `<strong>${html(amount)}</strong>${label ? ` <span>${html(label)}</span>` : ""}`;
}

type DetailPair = [string, string | number | null | undefined];
function factDetails(pairs: DetailPair[]) {
  return `<dl class="checklist-fact-details">${pairs.filter(([, value]) => value != null && value !== "").map(([label, value]) =>
    `<div><dt>${html(label)}</dt><dd>${html(typeof value === "number" ? factNumber.format(value) : value!)}</dd></div>`).join("")}</dl>`;
}

function visibleFact(row: FactRecord) {
  const f: FactFields = JSON.parse(row.fields);
  if (typeof f.measure !== "string" || typeof f.unit !== "string" || !Number.isFinite(f.value)) return "";
  const details = f.details ?? {};
  const label = (key: string) => typeof details[key] === "string" ? details[key] as string : undefined;
  const number = (key: string) => typeof details[key] === "number" ? details[key] as number : undefined;
  const price = row.record_type === factTypes.prices;
  const codeType = label("billing_code_type");
  const code = label("billing_code");
  const billingCode = [codeType, code].filter(Boolean).join(" ");
  const lookup = code && ((codeType === "MS-DRG" && /^\d{3}$/.test(code)) || codeType === "CPT");
  const codeLink = lookup
    ? link(base + "?" + new URLSearchParams({ view: "codes", system: codeType, code }), billingCode) : html(billingCode);
  const fileDay = label("file_last_updated_on");
  const index = label("index_release");
  const archived = row.source_id === archivedIndependence && index === "2026-11";
  const date = (value: string) => partialDate(value) || html(value);
  const period = row.period_start && row.period_end && row.period_start !== row.period_end
    ? `${date(row.period_start)} to ${date(row.period_end)}`
    : row.period_start ? date(row.period_start) : row.period_end ? `Through ${date(row.period_end)}` : "";
  const scopeNote = f.reporting_scope === "provider"
    ? "The provider’s report can include care at other locations."
    : f.reporting_scope === "organization" ? "The publisher reports for the organization or program shown in the source." : "";
  const checks = [
    details.bundle_has_psychiatric_revenue_code_0124 === true ? "Bundle includes psychiatric revenue code 0124." : "",
    details.bundle_has_rehab_revenue_code_0024 === true ? "Bundle includes rehabilitation revenue code 0024." : "",
  ].filter(Boolean);
  const bounds = number("ci95_lower") !== undefined && number("ci95_upper") !== undefined
    ? [number("ci95_lower"), number("ci95_upper")]
    : [number("publisher_confidence_lower"), number("publisher_confidence_upper")];
  const [low, high] = bounds;
  const denominator = number("denominator");
  const modifiers = Array.isArray(details.billing_code_modifiers) ? details.billing_code_modifiers.filter(v => typeof v === "string").join(", ") : "";
  const extra: DetailPair[] = price ? [
    ["Plan in source", label("plan") ?? "Not specified by the rate file"],
    ["Reporting entity", label("reporting_entity_name")],
    ["Reported billing name", label("payer_group_billing_label")],
    ["Billing class", label("billing_class")],
    ["Arrangement", label("arrangement")],
    ["Billing modifiers", modifiers],
    ["Code version", label("billing_code_version")],
    ["Provider group", label("provider_group_id")],
    ["CCN", label("provider_ccn")],
    ["NPI", label("provider_npi")],
    ["EIN", label("provider_ein")],
  ] : [
    ["Program", label("program")],
    ["Population", label("age_stratum") ?? label("publisher_cohort_band")],
    ["Denominator", denominator === undefined ? null : [factNumber.format(denominator), label("denominator_unit")].filter(Boolean).join(" ")],
    ["Observed infections", number("observed_infections")],
    ["Predicted infections", number("predicted_infections")],
    ["Reported interval", low === undefined || high === undefined ? null : `${factNumber.format(low)} to ${factNumber.format(high)}`],
  ];
  const indexLinks = new Map<string, string>();
  if (price && Array.isArray(details.payer_index_affiliations)) {
    for (const affiliation of details.payer_index_affiliations) {
      if (typeof affiliation?.index_url === "string" && typeof affiliation.issuer === "string")
        indexLinks.set(affiliation.index_url, externalLink(affiliation.index_url, affiliation.issuer + " issuer index"));
    }
  }
  const source = archived ? "" : externalLink(row.source_url, "Publisher record");
  const publisher = row.url === row.source_url ? "" : externalLink(row.url, row.title);
  const links = [source, ...indexLinks.values(), publisher, link(base + "?" + new URLSearchParams({ view: "records", id: row.id }), "Commons record")].filter(Boolean);
  return `<li class="checklist-fact">
    <div class="checklist-fact-head"><div><h5>${html(f.measure)}</h5>
      ${billingCode ? `<p class="checklist-code">${codeLink}${label("setting") ? ` <span>${html(label("setting")!)}</span>` : ""}</p>` : ""}</div>
      <p class="checklist-value">${factValue(f.value, f.unit)}</p></div>
    <p class="checklist-fact-identity"><span>${html(reportingScopes[f.reporting_scope])} scope</span>
      ${period ? `<span>Period ${period}</span>` : price ? "<span>Effective period unspecified</span>" : "<span>Period not stated</span>"}
      <span>${html(label("payer") || row.publisher)}</span>${label("network") ? `<span>${html(label("network")!)}</span>` : ""}</p>
    ${price && (fileDay || index) ? `<p class="checklist-fact-identity">${fileDay ? `<span>${archived ? "Archived file" : "File"} dated ${date(fileDay)}</span>` : ""}
      ${index ? `<span>Issuer index ${date(index)}</span>` : ""}</p>` : ""}
    ${scopeNote ? `<p>${scopeNote}</p>` : ""}
    ${label("facility_scope_note") ? `<p>${html(label("facility_scope_note")!)}</p>` : ""}
    <details class="checklist-fact-note"><summary>Scope, source and notes</summary>
      ${archived ? "<p>The November 2026 issuer index identifies this archived filing. The direct file is unavailable.</p>" : ""}
      ${f.notes ? `<p>${html(f.notes)}</p>` : ""}
      ${checks.map(text => `<p>${text}</p>`).join("")}
      ${extra.some(([, value]) => value != null && value !== "") ? factDetails(extra) : ""}
      <p>${html(row.source_locator)}</p>
      <div class="checklist-links">${links.join("")}</div>
    </details>
  </li>`;
}

function siteDetail(site: Matrix["sites"][number], matrix: Matrix, facts: FactRecord[]) {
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
      const archived = source?.id === archivedIndependence;
      return `<li class="checklist-source"><p>${externalLink(archived ? source.url : m.evidence_url,source?.title ?? "Publisher evidence")}</p>
        <p class="checklist-fact-identity"><span>${html(scopeName(m.scope))} scope</span>${m.display_name ? `<span>${html(m.display_name)}</span>` : ""}
          ${m.availability ? `<span>${html(scopeName(m.availability))}</span>` : ""}</p>
        ${m.evidence_locator ? "<p>" + html(m.evidence_locator) + "</p>" : ""}
        ${m.record_locator && m.record_locator !== m.evidence_locator ? "<p>" + html(m.record_locator) + "</p>" : ""}
        <div class="checklist-links">${!archived && m.record_url && m.record_url !== m.evidence_url ? externalLink(m.record_url,"Publisher record") : ""}
          ${observations ? link(observations,"Source observations") : ""}${file ? link(file,"Explore price file") : ""}
          ${source?.track && m.subject_id ? link(base + "?view=records&" + query,"View records") + link("/api/data/v1/records?" + query,"Source records") : ""}</div></li>`;
    });
    const inDomain = facts.slice(0,factLimit).filter(f => f.record_type === factTypes[d.id as keyof typeof factTypes]).map(visibleFact).filter(Boolean);
    const heading = d.id === "prices" ? "Verified payer-disclosed rates" : "Verified facts";
    const status = d.id === "prices" && site.price_coverage ? priceLevels[site.price_coverage] : statuses[cell.status];
    return `<li data-coverage="${cell.status}"><h3>${html(d.label)}</h3><strong>${html(status)}</strong>
      ${statusReasons[cell.status] ? `<p>${html(statusReasons[cell.status])}</p>` : ""}
      ${cell.note ? `<p>${html(cell.note)}</p>` : ""}
      ${inDomain.length ? `<section class="checklist-facts"><h4>${heading}</h4>
        ${d.id === "prices" ? "<p>These are institutional negotiated amounts from the cited files. Member cost and actual payment depend on the plan and claim.</p>" : ""}
        <ul>${inDomain.slice(0,4).join("")}</ul>
        ${inDomain.length > 4 ? `<details class="checklist-fact-more"><summary>Show ${count(inDomain.length - 4)} more ${d.id === "prices" ? "rates" : "facts"}</summary><ul>${inDomain.slice(4).join("")}</ul></details>` : ""}
      </section>` : ""}
      ${evidence.length ? `<details><summary>Evidence (${count(evidence.length)})</summary><ul>${evidence.join("")}</ul></details>` : ""}</li>`;
  }).join("");
  return `<h2>${html(site.name)}</h2><p>${html([site.address,site.city,site.state,site.zip].filter(Boolean).join(", "))}</p>
    <p class="checklist-fact-identity"><span>${html(scopeName(site.site_kind))}</span><span>${html(scopeName(site.status))}</span>
      <span>${site.in_hospital_denominator ? "Included in the inpatient hospital count" : "Outside the inpatient hospital count"}</span></p>
    <details><summary>Facility roster record</summary><p>Site ID ${html(site.id)}</p>${site.roster_locator ? `<p>${html(site.roster_locator)}</p>` : ""}
      <p>${externalLink(site.roster_url,"Facility source")}</p></details>
    ${facts.length > factLimit ? `<p>${link(base + "?" + new URLSearchParams({ view:"records", track:"hospital-evidence", subject_id:site.id }),"Browse the site’s complete reviewed records")}</p>` : ""}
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
  const countyName = county ? countyFull(county) : "All nine counties";
  const filters = { county, site, domain };
  const countyLinks = matrix.counties.map((c) => link(url({ county: c.county_fips, domain }), c.name + " (" + count(c.hospitals) + ")"));
  const fullView = !county && !site && !domain;
  const choices = roster ?? matrix.sites;
  const picker = choices.length ? `<form class="hospital-picker" method="get" action="${base}#site-checklist">
    <input type="hidden" name="view" value="hospital-coverage">
    ${county ? `<input type="hidden" name="county" value="${county}">` : ""}
    ${domain ? `<input type="hidden" name="domain" value="${html(domain)}">` : ""}
    <label>${county ? "Facility in " + html(countyName) : "Facility in the Delaware Valley"}
      <select name="site" required><option value="">Choose a site</option>${choices.map((s) =>
        `<option value="${html(s.id)}"${site === s.id ? " selected" : ""}>${html(s.name)} (${html(countyNames[s.county_fips]!)})</option>`).join("")}</select>
    </label><button class="button primary">View checklist</button></form>` : "";
  const navigation = `<h1>${title}</h1>
    <p>${count(matrix.regional_hospitals)} inpatient sites in a regional roster of ${count(matrix.regional_sites)} sites.</p>
    <p>${link(base+"?"+new URLSearchParams({view:"coverage",unit:site && !matrix.sites[0]?.in_hospital_denominator ? "other" : "hospital",county,id:site}),"Check research coverage")}</p>
    ${picker}
    ${site ? "" : `<nav class="commons-shortcuts" aria-label="Coverage by county">${link(url({domain}),"All counties")}${countyLinks.join("")}</nav>`}
    <details class="rr-details"><summary>Download coverage data</summary>
      <div class="checklist-links">${link(url({county,site,format:"csv",layout:"sites"},true),"Inpatient hospital CSV (one row per site)")}${fullView ? "" : link(url({...filters,format:"csv"},true),"Download selected coverage CSV")}${link(url({format:"csv"},true),"Full matrix CSV including unmatched source entities")}${link(url(filters,true),"JSON")}</div>
    </details>`;
  if (site) {
    const selected = matrix.sites[0]!;
    const facts = await checklistFacts(db, selected, matrix);
    return {status:200,title,content:`<div class="rr-view">${navigation}
      <section id="site-checklist"><nav class="checklist-links" aria-label="Site checklist">${link(url({county,domain}) + "#sites","Back to sites")}${county ? link(url({domain}),"All counties") : ""}${domain ? link(url({county,site}) + "#site-checklist","Show all domains") : ""}</nav>
      ${siteDetail(selected,matrix,facts)}${identity}${events}</section></div>`};
  }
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
  const unmatchedUrl = (page: number) => url({county,domain,unmatched_page:page === 1 ? "" : String(page)}) + "#unmatched";
  const unmatchedNav = [unmatchedPage > 1 ? link(unmatchedUrl(unmatchedPage - 1),"Previous") : "",
    start + 30 < matrix.unmatched.length ? link(unmatchedUrl(unmatchedPage + 1),"Next") : ""].filter(Boolean).join(" · ");
  const pastEnd = matrix.unmatched.length && !unlinked
    ? `<p>No unmatched entities on this page. ${link(unmatchedUrl(1),"First page")}</p>` : "";
  return {status:200,title,content:`<div class="rr-view">${navigation}<h2>${html(countyName)} · ${count(matrix.selected_hospitals)} inpatient hospital sites</h2>
    ${hospitalDefinitions()}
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
    ${unlinked ? `<div class="table-scroll"><table class="data-table"><thead><tr><th scope="col">Source entity</th><th scope="col">Source</th><th scope="col">Reporting unit</th><th scope="col">Reason</th></tr></thead><tbody>${unlinked}</tbody></table></div>${unmatchedNav}` : pastEnd}</div>`};
}
