// Institution identity in the data commons: a hospital site, a Medicare provider, a financial
// reporter and a price-file host are separate entities with their own identifiers, joined by dated
// links. A shared price-file host is hosting only, never evidence of common ownership. Counties are kept by geographic use with a decision, evidence and status; an unresolved
// county is flagged in every view and download that shows it. Rows come from ops/commons_identity.py.
import { externalLink, html } from "../ingest/public-directory-ui";
import type { CommonsDb } from "./commons";
import { QueryError, toCsv } from "./commons-query";

export const institutionsRoute = "/institutions";
const api = "/api/data/v1" + institutionsRoute;

export type IdentityEntity = { id: string; kind: string; name: string; state: string | null; source: string; source_url: string; source_locator: string };
export type CountyDecision = { entity_id: string; report_id: string; use: string; county_fips: string | null; county_name: string;
  published_value: string; decision: string; status: "resolved" | "unresolved"; method: string; evidence_url: string;
  evidence_locator: string; decided: string; note: string };
type Identifier = { entity_id: string; namespace: string; identifier: string; role: string; source_url: string; source_locator: string };
type Link = { direction: "out" | "in"; from_id: string; to_id: string; relationship: string; valid_from: string | null; valid_to: string | null;
  observed: string | null; source: string; evidence_url: string; evidence_locator: string; other_id: string; other_kind: string; other_name: string };
type Report = { id: string; reporter_id: string; source: string; source_record_id: string; period_start: string | null; period_end: string;
  in_commons: number; source_url: string; source_locator: string };

export const kinds = { site: "Hospital site", medicare_provider: "Medicare provider", financial_reporter: "Financial reporter", price_file_host: "Price-file host" } as const;
export const uses = { as_filed: "As filed", provider_file: "CMS provider file", located: "Located", mailing: "Mailing" } as const;
export const decisions = {
  placed: "Places it in this county", outside_region: "Outside the nine counties", confirmed: "Agrees with the located county",
  conflicts: "Differs from the located county", missing: "Blank in the source",
  placeholder: "Placeholder in the source, not a county", retained: "Kept as filed", unverified: "Not verified",
} as const;
const relationships: Record<string, string> = {
  "reporting-facility": "Medicare provider of the site", "shared-reporting-unit": "Medicare provider shared with other sites",
  "historical-provider": "Former Medicare provider", "reported-program": "Program reported under the provider",
  files_cost_report_for: "Files cost reports for", "billing-organization": "Bills under the IRS filer",
  lists_facility_schedule_h: "Lists the site on Schedule H Part V", price_file_hosted_by: "Price file listed by the index hosted at",
};
const namespaces: Record<string, string> = {
  "roster-site": "Roster site", "state-facility": "State facility", "cms-ccn": "CMS Certification Number", "cms-cost-report-provider": "Cost report provider",
  "irs-ein": "EIN", npi: "NPI", "nj-facility": "NJ facility", "nj-hospital-license": "NJ hospital license",
  "pa-hospital-questionnaire": "PA hospital questionnaire", "pa-facility-building": "PA facility building", "va-station": "VA station", "price-index-host": "Price index host",
};
const label = (table: Record<string, string>, key: string) => table[key] ?? key.replaceAll(/[_-]/g, " ");

/** Query parameters the institutions route reads, as documented in /api/data/v1/_mapping. */
export const institutionsMapping = {
  description: "Institution identities: hospital sites (roster IDs), Medicare providers (CCN), financial reporters (cost-report providers and IRS filers) and price-file hosts (hosting only, not ownership), their identifiers, dated links, financial reports and county decisions by geographic use. Without id, ccn, ein or site, lists entities; format=csv returns one row per county decision.",
  parameters: {
    id: "Entity ID, such as site:nj:NJ10402, provider:310014, reporter:cms-cost-report:310014, reporter:irs-990:210634484 or price-file-host:www.virtua.org.",
    ccn: "Six-character CMS Certification Number; selects provider:<CCN>.",
    ein: "Nine-digit EIN of a reviewed IRS filer; selects reporter:irs-990:<EIN>.",
    site: "Hospital roster site ID, such as nj:NJ10402; selects site:<ID>.",
    kind: "List filter: " + Object.keys(kinds).join(", ") + ".",
    county_status: "resolved or unresolved. The list marks an entity unresolved if any county decision is unresolved. CSV filters individual decisions by status.",
    entity_status: "CSV only: resolved limits decisions to entities with all decisions resolved. unresolved limits them to entities with at least one unresolved decision. Applies before use and county_status.",
    use: "CSV filter: " + Object.keys(uses).join(", ") + ".",
    format: "json (default) or csv.",
  },
  uses, decisions, statuses: { resolved: "Reviewed evidence confirms the county for this use.", unresolved: "No reviewed evidence confirms it; flagged wherever it is shown." },
};

export const missingIdentitySchema = (error: unknown) => error instanceof Error && /no such table: (?:main\.)?institution_/.test(error.message);

async function rows<T>(db: CommonsDb, sql: string, ...values: unknown[]) {
  const statement = db.prepare(sql);
  return (await (values.length ? statement.bind(...values) : statement).all<T>()).results;
}
const marks = (values: unknown[]) => values.map(() => "?").join(",");

function selected(params: URLSearchParams) {
  const id = params.get("id"), ccn = params.get("ccn"), ein = params.get("ein"), site = params.get("site");
  const given = [id, ccn, ein, site].filter((v) => v !== null);
  if (given.length > 1) throw new QueryError("Use one of id, ccn, ein or site.");
  if (id !== null && (id.length > 200 || !/^(site|provider|reporter|price-file-host):[\w:.-]+$/.test(id))) throw new QueryError("Invalid entity ID.");
  if (ccn !== null && !/^[0-9A-Z]{6}$/.test(ccn)) throw new QueryError("A CCN has six characters.");
  if (ein !== null && !/^\d{9}$/.test(ein)) throw new QueryError("An EIN has nine digits.");
  if (site !== null && (site.length > 160 || !/^[\w:.-]+$/.test(site))) throw new QueryError("Invalid roster site ID.");
  return id ?? (ccn ? "provider:" + ccn : ein ? "reporter:irs-990:" + ein : site ? "site:" + site : "");
}

/** An entity with its identifiers, links in both directions, reports (each once) and county decisions. */
export async function entityDetail(db: CommonsDb, id: string) {
  const [[entity], identifiers, links] = await Promise.all([
    rows<IdentityEntity>(db, "SELECT * FROM institution_entities WHERE id=?", id),
    rows<Identifier>(db, "SELECT * FROM institution_identifiers WHERE entity_id=? ORDER BY namespace,identifier", id),
    rows<Link>(db, `SELECT 'out' AS direction,l.*,e.id AS other_id,e.kind AS other_kind,e.name AS other_name FROM institution_links l JOIN institution_entities e ON e.id=l.to_id WHERE l.from_id=?
      UNION ALL SELECT 'in' AS direction,l.*,e.id AS other_id,e.kind AS other_kind,e.name AS other_name FROM institution_links l JOIN institution_entities e ON e.id=l.from_id WHERE l.to_id=?
      ORDER BY direction DESC,relationship,other_name,other_id`, id, id),
  ]);
  if (!entity) return null;
  // Reporters for this entity: itself, those linked to it, and those filing for its Medicare providers.
  const providers = [...new Set([...(entity.kind === "medicare_provider" ? [id] : []), ...links.filter((l) => l.other_kind === "medicare_provider").map((l) => l.other_id)])];
  const reporters = new Set([...(entity.kind === "financial_reporter" ? [id] : []), ...links.filter((l) => l.other_kind === "financial_reporter").map((l) => l.other_id)]);
  if (providers.length) for (const r of await rows<{ from_id: string }>(db, `SELECT from_id FROM institution_links WHERE relationship='files_cost_report_for' AND to_id IN (${marks(providers)})`, ...providers)) reporters.add(r.from_id);
  const reporterIds = [...reporters].sort();
  const related = [...new Set([...providers, ...reporterIds])].filter((other) => other !== id);
  const [reports, counties, shared, names] = await Promise.all([
    reporterIds.length ? rows<Report>(db, `SELECT * FROM institution_reports WHERE reporter_id IN (${marks(reporterIds)}) ORDER BY reporter_id,period_end,id`, ...reporterIds) : [],
    rows<CountyDecision>(db, `SELECT * FROM institution_counties WHERE entity_id IN (${marks([id, ...related])}) ORDER BY entity_id,report_id,use`, id, ...related),
    // Sites each cost-report reporter covers through its Medicare provider: one report, several sites.
    reporterIds.length ? rows<{ reporter: string; sites: number }>(db, `SELECT f.from_id AS reporter,COUNT(DISTINCT s.from_id) AS sites FROM institution_links f
      JOIN institution_links s ON s.to_id=f.to_id AND s.from_id LIKE 'site:%' WHERE f.relationship='files_cost_report_for' AND f.from_id IN (${marks(reporterIds)}) GROUP BY f.from_id`, ...reporterIds) : [],
    related.length ? rows<{ id: string; kind: string; name: string }>(db, `SELECT id,kind,name FROM institution_entities WHERE id IN (${marks(related)})`, ...related) : [],
  ]);
  const own = counties.filter((c) => c.entity_id === id);
  const sites = new Map(shared.map((s) => [s.reporter, s.sites]));
  const nameOf = new Map(names.map((n) => [n.id, n]));
  return {
    entity, identifiers, links,
    counties: own,
    county_status: own.some((c) => c.status === "unresolved") ? "unresolved" : own.length ? "resolved" : "none",
    related_counties: counties.filter((c) => c.entity_id !== id).map((c) => ({ ...c, entity_name: nameOf.get(c.entity_id)?.name ?? c.entity_id, entity_kind: nameOf.get(c.entity_id)?.kind })),
    reporters: reporterIds.map((reporter) => ({
      id: reporter, name: reporter === id ? entity.name : nameOf.get(reporter)?.name ?? reporter,
      reports: reports.filter((r) => r.reporter_id === reporter).length, sites: sites.get(reporter) ?? null,
    })),
    // Each report appears once, however many sites or providers lead to it.
    reports,
    report_counts: { total: reports.length, in_commons: reports.filter((r) => r.in_commons).length },
  };
}
export type EntityDetail = NonNullable<Awaited<ReturnType<typeof entityDetail>>>;

const csvColumns = ["entity_id", "entity_kind", "entity_name", "report_id", "use", "county_fips", "county_name", "published_value", "decision", "status", "flag", "method", "evidence_url", "evidence_locator", "decided", "note"];

export async function institutionsApi(db: CommonsDb, params: URLSearchParams) {
  const format = params.get("format") || "json";
  if (format !== "json" && format !== "csv") throw new QueryError("Choose JSON or CSV.");
  const id = selected(params);
  const kind = params.get("kind") || "", status = params.get("county_status") || "", use = params.get("use") || "";
  const entityStatus = params.get("entity_status");
  if (kind && !Object.hasOwn(kinds, kind)) throw new QueryError("Unknown entity kind.");
  if (status && status !== "resolved" && status !== "unresolved") throw new QueryError("county_status is resolved or unresolved.");
  if (entityStatus && (format !== "csv" || (entityStatus !== "resolved" && entityStatus !== "unresolved")))
    throw new QueryError("entity_status is resolved or unresolved and requires format=csv.");
  if (use && !Object.hasOwn(uses, use)) throw new QueryError("Unknown county use.");
  const headers = { "access-control-allow-origin": "*", "cache-control": "no-store" };
  try {
    if (format === "csv") {
      const where: string[] = [], values: string[] = [];
      if (id) { where.push("c.entity_id=?"); values.push(id); }
      if (kind) { where.push("e.kind=?"); values.push(kind); }
      if (status) { where.push("c.status=?"); values.push(status); }
      if (entityStatus) where.push(`${entityStatus === "resolved" ? "NOT " : ""}EXISTS
        (SELECT 1 FROM institution_counties other WHERE other.entity_id=c.entity_id AND other.status='unresolved')`);
      if (use) { where.push("c.use=?"); values.push(use); }
      const decisionsRows = await rows<CountyDecision & { entity_kind: string; entity_name: string }>(db,
        `SELECT c.*,e.kind AS entity_kind,e.name AS entity_name FROM institution_counties c JOIN institution_entities e ON e.id=c.entity_id
        ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY c.entity_id,c.report_id,c.use`, ...values);
      return new Response(toCsv(decisionsRows.map((r) => ({ ...r, flag: r.status === "unresolved" ? "UNRESOLVED" : "" })), csvColumns), { headers: {
        ...headers, "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="institution-counties.csv"' } });
    }
    if (id) {
      const detail = await entityDetail(db, id);
      return detail ? Response.json(detail, { headers }) : Response.json({ error: "entity_not_found", message: "No institution has that ID." }, { status: 404, headers });
    }
    const list = await rows<IdentityEntity & { unresolved: number; decisions: number }>(db, `SELECT e.id,e.kind,e.name,e.state,
        (SELECT COUNT(*) FROM institution_counties c WHERE c.entity_id=e.id AND c.status='unresolved') AS unresolved,
        (SELECT COUNT(*) FROM institution_counties c WHERE c.entity_id=e.id) AS decisions
      FROM institution_entities e ${kind ? "WHERE e.kind=?" : ""} ORDER BY e.kind,e.name COLLATE NOCASE,e.id`, ...(kind ? [kind] : []));
    const entities = list.filter((e) => !status || (status === "unresolved" ? e.unresolved > 0 : e.decisions > 0 && e.unresolved === 0))
      .map((e) => ({ ...e, county_status: e.unresolved ? "unresolved" : e.decisions ? "resolved" : "none", href: api + "?id=" + encodeURIComponent(e.id) }));
    const csv = new URLSearchParams({ format: "csv" });
    if (kind) csv.set("kind", kind);
    if (status) csv.set("county_status", status);
    // Mixed entities have resolved rows but are absent from the resolved list.
    if (status === "resolved") csv.set("entity_status", status);
    if (use) csv.set("use", use);
    return Response.json({ filters: { kind, county_status: status }, total: entities.length, entities, csv: api + "?" + csv }, { headers });
  } catch (error) {
    if (missingIdentitySchema(error)) return Response.json({ error: "identity_unavailable", message: "Institution identities are not loaded." }, { status: 503, headers });
    throw error;
  }
}

/** County decisions for every CMS cost report, keyed by report record number; null when the identity rows are not loaded. */
export async function costReportCounties(db: CommonsDb) {
  try {
    const [decided, sites] = await Promise.all([
      rows<CountyDecision & { record: string; ccn: string }>(db, `SELECT r.source_record_id AS record,substr(r.reporter_id,26) AS ccn,c.* FROM institution_reports r
        JOIN institution_counties c ON c.report_id=r.id WHERE r.source LIKE 'regional:cms-hospital-cost-report-%'`),
      // Counties of the roster sites each Medicare provider reports for, and the site whose provider it is.
      rows<{ ccn: string; site: string; relationship: string; county_fips: string; county_name: string }>(db, `SELECT substr(l.to_id,10) AS ccn,l.from_id AS site,l.relationship,c.county_fips,c.county_name
        FROM institution_links l JOIN institution_counties c ON c.entity_id=l.from_id AND c.use='located' AND c.report_id=''
        WHERE l.from_id LIKE 'site:%' AND l.to_id LIKE 'provider:%' AND l.relationship IN ('reporting-facility','shared-reporting-unit')`),
    ]);
    const reports = new Map<string, Partial<Record<keyof typeof uses, CountyDecision>>>();
    for (const row of decided) (reports.get(row.record) ?? reports.set(row.record, {}).get(row.record)!)[row.use as keyof typeof uses] = row;
    const providers = new Map<string, { sites: string[]; counties: Set<string>; profile?: string }>();
    for (const row of sites) {
      const held = providers.get(row.ccn) ?? providers.set(row.ccn, { sites: [], counties: new Set() }).get(row.ccn)!;
      held.sites.push(row.site);
      held.counties.add(row.county_name || row.county_fips);
      if (row.relationship === "reporting-facility" && !held.profile) held.profile = row.site.slice("site:".length);
    }
    return { reports, providers };
  } catch (error) {
    if (missingIdentitySchema(error)) return null;
    throw error;
  }
}
export type CostReportCounties = NonNullable<Awaited<ReturnType<typeof costReportCounties>>>;

// Site profile --------------------------------------------------------------------------------

const span = (from: string | null, to: string | null, observed: string | null) =>
  from || to ? `${from ?? "…"} to ${to ?? "…"}` : observed ? `Observed ${observed}` : "Undated";
const countyText = (c: CountyDecision) => c.county_fips ? c.county_name || c.county_fips : "None";
export const unresolvedFlag = '<strong class="identity-flag">County unresolved</strong>';

function countyRow(c: CountyDecision, who: string) {
  return `<tr${c.status === "unresolved" ? ' data-status="unresolved"' : ""}><th scope="row">${html(uses[c.use as keyof typeof uses] ?? c.use)}<small>${html(who)}</small></th>
    <td>${html(countyText(c))}${c.published_value && c.use !== "located" ? `<small>Published: ${html(c.published_value)}</small>` : ""}</td>
    <td>${html(decisions[c.decision as keyof typeof decisions] ?? c.decision)}${c.status === "unresolved" ? " " + unresolvedFlag : ""}${c.note ? `<small>${html(c.note)}</small>` : ""}</td>
    <td>${externalLink(c.evidence_url, c.method)}<small>${html(c.evidence_locator)} · ${html(c.decided)}</small></td></tr>`;
}

/** Identifiers, dated links and county decisions on a hospital site's profile. */
export async function siteIdentity(db: CommonsDb, siteId: string) {
  let detail: EntityDetail | null;
  try {
    detail = await entityDetail(db, "site:" + siteId);
  } catch (error) {
    if (missingIdentitySchema(error)) return "";
    throw error;
  }
  if (!detail) return "";
  // The site's own county, then each Medicare provider's file county and the latest cost report's decisions.
  const latest = new Map<string, string>();
  for (const report of detail.reports) if (report.source.startsWith("regional:cms-")) latest.set(report.reporter_id, report.id);
  const county = [
    ...detail.counties.map((c) => countyRow(c, "Site address")),
    ...detail.related_counties.filter((c) => c.entity_kind === "medicare_provider").map((c) => countyRow(c, "Medicare provider " + c.entity_id.slice("provider:".length))),
    ...detail.related_counties.filter((c) => c.entity_kind === "financial_reporter" && c.report_id && c.report_id === latest.get(c.entity_id) && c.use !== "provider_file")
      .map((c) => countyRow(c, "Cost report " + c.report_id.slice("cms-cost-report:".length))),
  ].join("");
  const ids = detail.identifiers.map((i) => `<li><span>${html(label(namespaces, i.namespace))}</span> ${externalLink(i.source_url, i.identifier)}${i.role ? ` <small>${html(label(relationships, i.role))}</small>` : ""}</li>`).join("");
  const linkRows = detail.links.map((l) => `<tr><th scope="row">${html(label(relationships, l.relationship))}<small>${l.direction === "out" ? "This site →" : "→ This site"}</small></th>
    <td>${html(l.other_name)}<small>${html(label(kinds, l.other_kind))} · ${html(l.other_id.replace(/^[a-z_-]+:/, "").replace(/^(cms-cost-report|irs-990):/, ""))}</small></td>
    <td>${html(span(l.valid_from, l.valid_to, l.observed))}</td><td>${externalLink(l.evidence_url, "Evidence")}<small>${html(l.evidence_locator)}</small></td></tr>`).join("");
  const reporters = detail.reporters.map((r) => `<li>${html(r.name)} <small>${html(r.id.startsWith("reporter:irs-990:") ? "IRS filer, whole organization" : "Medicare cost report")} · ${r.reports} ${r.reports === 1 ? "report" : "reports"}${r.sites && r.sites > 1 ? ` · shared by ${r.sites} sites` : ""}</small></li>`).join("");
  return `<section class="hospital-identity" aria-labelledby="identity-title"><h3 id="identity-title" class="sr-only">Identity and county</h3>
    ${county ? `<div class="table-scroll"><table class="data-table identity-counties"><caption>County by use</caption><thead><tr><th scope="col">Use</th><th scope="col">County</th><th scope="col">Decision</th><th scope="col">Evidence</th></tr></thead><tbody>${county}</tbody></table></div>` : ""}
    ${detail.reports.length ? `<p class="identity-reports">${detail.report_counts.total} financial ${detail.report_counts.total === 1 ? "report" : "reports"} linked, each counted once.</p><ul class="identity-reporters">${reporters}</ul>` : ""}
    ${linkRows ? `<div class="table-scroll"><table class="data-table identity-links"><caption>Links</caption><thead><tr><th scope="col">Relationship</th><th scope="col">Entity</th><th scope="col">Dates</th><th scope="col">Evidence</th></tr></thead><tbody>${linkRows}</tbody></table></div>` : ""}
    ${ids ? `<ul class="identity-ids" aria-label="Identifiers">${ids}</ul>` : ""}
    <p class="identity-api"><a href="${html(api + "?site=" + encodeURIComponent(siteId))}">Identity JSON</a> · <a href="${html(api + "?format=csv&id=" + encodeURIComponent("site:" + siteId))}">County decisions CSV</a></p></section>`;
}
