import { count, externalLink, html } from "../ingest/public-directory-ui";
import { countyFull, countyLabel, countyNames } from "./commons-query";
import { hospitalNavigation } from "./commons-hospital-nav";
import { recordDistribution, reviewedRecords, reviewSources, type SourceRow } from "./commons-records";
import type { CommonsDb } from "./commons";
import { hospitalClosedLabel, hospitalDisplayName } from "./hospital-names";
import { footnoteText, patientGroup, withFootnoteWords } from "./hospital-quality-words";

type Row = Awaited<ReturnType<typeof reviewedRecords>>["records"][number];
type Selection = Partial<Record<"track" | "source_id" | "county_fips" | "status" | "record_type" | "subject_id" | "hospital_links" | "after" | "id", string>>;
const base = "/discover/data";
const endpoint = "/api/data/v1/records";
const pageSize = 20;
const selectionKeys = ["track", "source_id", "county_fips", "status", "record_type", "subject_id", "hospital_links", "after", "id"] as const;
const statuses = ["reported", "suppressed", "unavailable"];
const herdSource = "nsf-ncses-herd";
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 10 });
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const compactMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });
const labelFor = (key: string) => key.replaceAll(/[-_]/g, " ").replace(/\b(rd|ror|ccn|npi|npis|dsh|ssi|ein|pmid|usd|nih|nct|fda|irs|cms|gdp|fips|api|sec|mrsa|hcahps|ghg|eui|naics|sic|osha|url|nj|epa|id|rn|340b)\b/gi,
  (word) => word.toLowerCase() === "npis" ? "NPIs" : word.toLowerCase() === "rd" ? "R&D" : word.toUpperCase()).replace(/^./, (letter) => letter.toUpperCase());
const trackNames: Record<string, string> = {
  "business-economy": "Business and economy",
  "healthcare-finance": "Healthcare finance",
  "drug-pricing-340b": "340B drug pricing program",
  "drug-pricing-340b-remedy": "340B Medicare payment remedy",
  "drug-pricing-340b-integrity": "340B Medicaid billing and audits",
  "drug-pricing-340b-disclosures": "340B hospital disclosures",
  "drug-pricing-340b-dsh": "Medicare cost reports and DSH",
  "drug-pricing-340b-policy": "340B contract-pharmacy policy",
  "drug-pricing-340b-reviews": "340B audits, disclosures and notices, grouped",
  "drug-pricing-asp-limits": "Medicare drug payment limits by quarter",
  "drug-pricing-drug-names": "Drug names for Medicare billing codes",
  "drug-pricing-medicare-spending": "Medicare drug spending",
  "hospital-ms-drg-weights": "Medicare hospital payment weights by stay type",
  "hospital-prices": "Hospital price files",
  "hospital-price-extracts": "Standardized hospital prices",
  "hospital-common-services": "Common service prices by hospital",
  "hospital-price-review": "Hospital price file dates and gaps",
  "hospital-quality": "Hospital quality and patient surveys",
  "hospital-quality-linked": "Quality reports for linked providers",
  "hospital-quality-va": "Veterans Affairs care comparisons",
  "hospital-quality-ipf": "Inpatient psychiatric quality measures",
  "hospital-quality-irf": "Inpatient rehabilitation quality measures",
  "hospital-quality-ltch": "Long-term care hospital quality measures",
  "hospital-quality-pch": "Cancer hospital quality measures",
  "hospital-quality-reference": "Medicare footnotes and patient groups",
  "hospital-safety-grades": "Hospital safety grades and surveys",
  "hospital-credit": "Hospital credit ratings and financing",
  "hospital-credit-filings": "Hospital bond disclosures in public filings",
  "hospital-capacity": "Hospital beds, occupancy and unit staffing",
  "hospital-utilization": "Hospital staffing and inpatient use",
  "hospital-workforce": "Hospital payroll staffing, paid hours and workplace injuries",
  "hospital-community": "Hospital community health reports",
  "hospital-pennsylvania": "Pennsylvania hospital performance and finances",
  "hospital-oversight": "Hospital ownership and oversight",
  "hospital-energy": "Hospital building energy use",
  "hospital-history-research": "Hospital births, closures and system statements",
  "hospital-locations": "Hospital locations in and near the region",
  "medicare-advantage": "Medicare Advantage plan enrollment",
  "nursing-homes": "Nursing home staffing, ownership and star ratings",
};
const sourceLabels: Record<string, string> = {
  "bls-qcew-annual": "Employment and wages by industry",
  "census-bfs-county-applications": "County business applications",
  "bea-county-gdp": "County GDP",
  "bea-county-personal-income": "County personal income",
  "cms-hospital-hai-2026-11": "Hospital infection measures",
  "cms-hospital-overall-stars-2026-11": "CMS overall hospital star ratings",
  "hrsa-340b-hospitals": "340B hospital registrations and contract pharmacies",
  "hrsa-340b-other-entities": "340B health center and clinic registrations and contract pharmacies",
  "hrsa-340b-outside-entities": "340B contracts between outside entities and regional pharmacies",
  "hrsa-340b-outside-hospitals": "340B registrations and contracts of nearby outside hospitals",
  "hrsa-340b-export-history": "340B registration changes",
  "hrsa-340b-prior-participation": "Hospitals with earlier 340B participation",
  "hrsa-340b-pharmacy-parents": "Parent companies of 340B contract pharmacies",
  "hrsa-340b-pharmacy-status": "340B contracts naming closed Rite Aid stores",
  "irs-form-990-compensation": "Form 990 compensation",
  "irs-form-990-compensation-2019-2021": "Form 990 compensation · 2019–2021",
  "irs-form-990-compensation-2022-2023": "Form 990 compensation · 2022–2023",
  "irs-form-990-compensation-2024-2025": "Form 990 compensation · 2024–2025",
  "njhcffa-recent-financings": "Healthcare bond financings",
  "cms-hospital-cost-report-2022": "CMS hospital cost reports · 2022",
  "cms-hospital-cost-report-2023": "CMS hospital cost reports · 2023",
  "cms-hospital-cost-report-2024": "CMS hospital cost reports · 2024",
  "nih-reporter-awards": "NIH project awards · 2025",
  "nih-reporter-awards-fy2022": "NIH project awards · 2022",
  "nih-reporter-awards-fy2023": "NIH project awards · 2023",
  "nih-reporter-awards-fy2024": "NIH project awards · 2024",
  "nih-reporter-awards-fy2026": "NIH project awards · 2026",
  "usaspending-assistance-obligations": "Federal grants by agency",
  "nih-reporter-publication-links": "NIH project–publication links",
  "nih-exporter-clinical-study-links": "NIH project–trial links",
  "nsf-ncses-herd": "University R&D expenditures",
  "njeda-csit-bridge-awardees": "New Jersey bridge grant announcements",
  "sec-form-d-data-sets": "SEC Form D filings",
};
export const sourceLabel = (source: SourceRow) => Object.hasOwn(sourceLabels, source.source_id) ? sourceLabels[source.source_id]! : source.title;
export const recordTrackLabel = (key: string) => Object.hasOwn(trackNames, key) ? trackNames[key]! : labelFor(key);
function queryFor(selection: Selection) {
  const result = new URLSearchParams();
  for (const key of selectionKeys) if (selection[key]) result.set(key, selection[key]!);
  return result;
}
function pageUrl(selection: Selection = {}) {
  const params = new URLSearchParams({ view: "records" });
  for (const [key, value] of queryFor(selection)) params.set(key, value);
  return base + "?" + params;
}
function dataUrl(selection: Selection, csv = false) {
  const params = queryFor(selection);
  params.set("size", String(pageSize));
  if (csv) params.set("format", "csv");
  return endpoint + "?" + params;
}
function nav(selection: Selection, label: string) {
  return `<a href="${html(pageUrl(selection))}">${html(label)}</a>`;
}
function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function field(row: Row, ...keys: string[]) {
  for (const key of keys) {
    const value = row.fields[key];
    if (typeof value === "string" && value) return value;
  }
  return "";
}
export function recordTitle(row: Row) {
  if (row.record_type === "340b-contract-pharmacy" && field(row, "pharmacy_name_as_reported")) return field(row, "pharmacy_name_as_reported");
  if (row.record_type === "340b-registration" && field(row, "facility_name_as_reported")) {
    return [field(row, "facility_name_as_reported"), field(row, "subdivision_as_reported")].filter(Boolean).join(" · ");
  }
  if (row.track === "hospital-price-extracts" && field(row, "file_scope_name")) {
    const code = [field(row, "code_type_as_published"), field(row, "code_as_published")].filter(Boolean).join(" ");
    return [field(row, "file_scope_name"), code].filter(Boolean).join(" · ");
  }
  const name = field(row, "person_name_as_filed", "facility_name_as_reported", "roster_facility_name", "opais_parent_name",
    "hospital_name_as_reported", "name_as_reported", "device_name_as_filed",
    "facility_name", "hospital_name", "property_name", "establishment_name", "hospital", "document_title", "title",
    "subject_name", "location", "lookup_title",
    "institution_as_reported", "issuer_name", "recipient_name", "recipient_name_as_reported", "borrower", "name");
  // One name per hospital. Only a filed facility name is replaced, never a person, document or device.
  const facility = row.subject_type === "facility" && name === field(row, "facility_name_as_reported", "roster_facility_name", "hospital_name_as_reported", "facility_name", "hospital_name", "hospital");
  if (name) return (facility && hospitalDisplayName(row.subject_id)) || name;
  if (row.record_type === "hospital-price-file" && Array.isArray(row.fields.locations)) {
    const names = row.fields.locations.flatMap((v) => isObject(v) && typeof v.location === "string" ? [v.location] : []);
    if (names.length) return names.join(" / ");
  }
  if (row.subject_type === "county" && row.county_fips) return countyFull(row.county_fips);
  const project = field(row, "core_project_number");
  if (project) return [project, field(row, "pmid") ? "PMID " + field(row, "pmid") : field(row, "nct_id")].filter(Boolean).join(" · ");
  return row.subject_id ?? row.source_record_id ?? row.id;
}
function period(row: Row) {
  if (row.record_type === "research-expenditures" && typeof row.fields.institution_fiscal_year === "number") return "Institution FY " + row.fields.institution_fiscal_year;
  if (row.fields.compensation_calendar_year) return "Compensation year " + row.fields.compensation_calendar_year;
  const start = row.period_start, end = row.period_end;
  if (!start && !end) {
    if (row.record_type === "340b-hospital-disclosure") {
      const date = field(row, "document_date");
      return date ? (date.length === 4 ? "Document year " : "Document date ") + date : "Undated";
    }
    const release = field(row, "publisher_release");
    return release ? "Publisher release " + release : "Period not stated";
  }
  if (start === end) return start!;
  if (start && end && start.endsWith("-01-01") && end === start.slice(0, 4) + "-12-31") return start.slice(0, 4);
  return [start, end].filter(Boolean).join(" – ");
}

type Highlight = { label: string; value: string };
function highlight(row: Row): Highlight {
  const f = row.fields;
  if (row.track.startsWith("hospital-") && typeof f.measure_label === "string" && "value" in f) {
    const label = f.measure_label;
    if (f.value === null) return { label, value: row.status === "suppressed" ? "Suppressed" : "Unavailable" };
    const unit = typeof f.unit === "string" ? f.unit : "";
    const value = typeof f.value === "number" ? number.format(f.value) : String(f.value);
    if (unit === "%" || unit === "percent") return { label, value: value + "%" };
    if (unit === "response" || unit === "category") return { label, value };
    return { label, value: [value, unit].filter(Boolean).join(" ") };
  }
  if (row.record_type === "quarterly-hospital-staffing") {
    const ratio = isObject(f.average_daily_patients_per_staff) ? f.average_daily_patients_per_staff["Registered Professional Nurse"] : null;
    if (typeof ratio === "number") return { label: "Average daily patients per registered nurse", value: number.format(ratio) };
    if (typeof f.average_daily_patients === "number") return { label: "Average daily patients", value: number.format(f.average_daily_patients) };
    return { label: "Unit", value: field(row, "measure_label") };
  }
  if (row.record_type === "issuer-reported-credit-rating" || row.record_type === "public-filing-credit-rating") {
    return { label: field(row, "rating_agency") || (f.agency_selection_basis ? "Highest rating reported in filing" : "Rating at disclosure"), value: field(row, "rating") || "Unavailable" };
  }
  if (row.record_type === "hospital-price-extract-inventory" && typeof f.standardized_item_count === "number") {
    return { label: "Hospital Ledger standardized items", value: count(f.standardized_item_count) };
  }
  if (row.record_type === "publisher_lookup") return { label: "Access", value: "Publisher lookup" };
  const absent = field(row, "opais_absent_since_export");
  if (absent && (row.record_type === "340b-registration" || row.record_type === "340b-contract-pharmacy")) {
    return { label: `Last listed in OPAIS ${field(row, "opais_last_seen_export")}`, value: "No longer in OPAIS" };
  }
  if (row.record_type === "340b-registration") {
    const value = f.participating === true ? "Participating" : field(row, "termination_date") ? "Terminated" : "Not participating";
    return { label: field(row, "entity_type_label", "entity_type") || "340B registration", value };
  }
  if (row.record_type === "340b-contract-pharmacy") {
    const status = field(row, "contract_status");
    return { label: "Contract pharmacy", value: status === "active" ? "Active" : status === "future" ? "Not yet started" : "Ended" };
  }
  if (row.record_type === "340b-medicaid-carve-in") {
    return { label: "Medicaid fee-for-service", value: f.registration_ended_by_quarter_start === true ? "Ended by quarter start" : "Carve-in" };
  }
  if (row.record_type === "340b-covered-entity-audit") {
    return { label: "Corrective action status", value: field(row, "corrective_action_status") || "See audit findings" };
  }
  if (row.record_type === "340b-hospital-disclosure") {
    const label = labelFor(field(row, "disclosure_kind") || "Hospital disclosure");
    return { label, value: typeof f.amount_usd === "number" ? money.format(f.amount_usd) : "Narrative disclosure" };
  }
  if (row.record_type === "340b-cost-report-dsh") {
    return { label: "Medicare DSH adjustment", value: typeof f.dsh_adjustment_percentage === "number"
      ? number.format(f.dsh_adjustment_percentage) + "%" : "Not reported" };
  }
  if (row.record_type === "340b-contract-pharmacy-policy" || row.record_type === "340b-manufacturer-notice-index") {
    return { label: field(row, "policy_kind"), value: field(row, "policy_status") };
  }
  if (row.record_type === "340b-opps-remedy-payment" && f.lump_sum_remedy_usd === 0) {
    return { label: "CMS published zero remedy", value: money.format(0) };
  }
  if (row.record_type === "hospital-payer-rates" && Array.isArray(f.payer_rates)) {
    return { label: "Published payer and plan entries in this record", value: count(f.payer_rates.length) };
  }
  if (row.record_type === "hospital-price-file") {
    return { label: "Price file", value: row.status === "unavailable" ? "Unavailable" : "Published file" };
  }
  if (row.record_type === "state-hospital-financial-report" && isObject(f.net_patient_revenue_usd)
    && typeof f.net_patient_revenue_usd.total === "number") {
    return { label: "Net patient revenue", value: money.format(f.net_patient_revenue_usd.total) };
  }
  if (row.record_type === "hospital-consolidated-debt" && typeof f.total_long_term_debt_obligations === "number") {
    return { label: "Total long-term debt obligations", value: [number.format(f.total_long_term_debt_obligations), field(row, "unit")].filter(Boolean).join(" ") };
  }
  if (row.track === "hospital-community") {
    const cycle = field(row, "cycle_as_reported");
    if (cycle) return { label: "Reporting cycle", value: cycle };
    if (typeof f.document_year === "number") return { label: "Document year", value: String(f.document_year) };
    return { label: "Document scope", value: labelFor(field(row, "document_scope") || "unavailable") };
  }
  if (row.record_type === "hospital-financial-report" && typeof f.operating_margin_fraction === "number") {
    return { label: "Operating margin", value: number.format(100 * f.operating_margin_fraction) + "%" };
  }
  const hospitalMetric: Record<string, [string, string]> = {
    "occupational-injury-summary": ["injuries", "Recorded injuries"],
    "hospital-capacity": ["staffed_beds", "Staffed beds"],
    "inpatient-unit-capacity": ["staffed_beds", "Staffed beds"],
    "hospital-emergency-utilization": ["emergency_room_visits", "Emergency room visits"],
    "hospital-condition-outcomes": ["total_number_of_cases", "Cases"],
  };
  const metricField = hospitalMetric[row.record_type ?? ""];
  if (metricField) {
    const value = f[metricField[0]];
    return { label: metricField[1], value: typeof value === "number" ? number.format(value) : "Unavailable" };
  }
  const moneyFields: Record<string, [string, string]> = {
    "tax-exempt-bond-filing": ["issue_price_usd", "Bond issue price at issuance"],
    "hospital-bond-proceeds": ["proceeds_usd_as_reported_rounded", "Reported proceeds (rounded)"],
    "hospital-standard-charge": ["discounted_cash_usd", "Discounted cash price"],
    "hospital-price-extract-item": ["discounted_cash_usd", "Standardized discounted cash price"],
    "research-award": ["award_amount_usd", f.is_subproject ? "Subproject amount, included in its parent award" : "Award amount"],
    "federal-assistance-obligations": ["obligations_usd", "Federal grant obligations"],
    "research-expenditures": ["total_rd_expenditures_usd", "Total R&D"],
    "hospital-provider-cost-report": ["net_patient_revenue", "Net patient revenue"],
    "340b-opps-remedy-payment": ["lump_sum_remedy_usd", "One-time Medicare remedy"],
    "form-990-part-vii-compensation": ["reportable_filer_usd", "Reportable from filer"],
    "form-990-schedule-j-compensation": ["total_filer_usd", "Schedule J total from filer"],
    "healthcare-bond-financing": ["financing_amount", "Financing amount"],
    "exempt-offering-notice": ["reported_amount_sold_usd", "Reported amount sold"],
    "county_personal_income": ["per_capita_personal_income", "Per capita personal income"],
  };
  // A person paid by a related organization has zero from the filer. Show the pay the form does report.
  const relatedPay: Record<string, [string, string, string]> = {
    "form-990-part-vii-compensation": ["reportable_filer_usd", "reportable_related_organizations_usd", "Reportable from related organizations"],
    "form-990-schedule-j-compensation": ["total_filer_usd", "total_related_organizations_usd", "Schedule J total from related organizations"],
  };
  const pay = relatedPay[row.record_type ?? ""];
  const related = pay ? f[pay[1]] : null;
  if (pay && !f[pay[0]] && typeof related === "number" && related > 0) return { label: pay[2], value: money.format(related) };
  const metric = moneyFields[row.record_type ?? ""];
  if (metric) {
    const entry = f[metric[0]];
    const value = isObject(entry) ? entry.value : entry;
    const status = isObject(entry) && typeof entry.status === "string" ? entry.status : row.status;
    // A cost report with no reported amount is still a filing: its blank cells were not reported, not withheld.
    const blankFiling = row.record_type === "hospital-provider-cost-report" && status === "unavailable" && value === null;
    return { label: metric[1], value: status && status !== "reported" && !blankFiling ? labelFor(status) : typeof value === "number" ? money.format(value) : "Not reported" };
  }
  const info: Record<string, [string, string]> = {
    "hospital-survey": ["survey_type", "Survey type"],
    "organizational-relationship": ["organization_name", "Reported organization"],
    "ownership-transaction": ["event_type_as_reported", "Transaction"],
    employment_and_wages: ["industry_title", "Industry"],
    organization_profile: ["registry_status", "Registry status"],
    provider_identity: ["ccn", "CMS certification number"],
    "fda-510k-clearance": ["decision_label", "FDA decision"],
    "fda-de-novo-grant": ["decision_label", "FDA decision"],
    "state-bridge-grant-announcement": ["program_as_reported", "Program"],
    hospital_infection_measure: ["measure_label", "Measure"],
    "research-project-publication-link": ["pmid", "PubMed ID"],
    "research-project-trial-link": ["nct_id", "ClinicalTrials.gov ID"],
  };
  if (row.record_type === "employment_and_wages" && isObject(f.employment_annual_average)) {
    const jobs = f.employment_annual_average;
    return { label: "Annual average jobs", value: jobs.status === "reported" && typeof jobs.value === "number" ? count(jobs.value) : typeof jobs.status === "string" ? labelFor(jobs.status) : "Not reported" };
  }
  if (row.record_type === "hospital_infection_measure" && isObject(f.components) && isObject(f.components.sir)) {
    const sir = f.components.sir;
    return { label: "Standardized infection ratio", value: sir.status === "reported" && typeof sir.value === "number" ? String(sir.source_score ?? sir.value) : typeof sir.status === "string" ? labelFor(sir.status) : "Not reported" };
  }
  if (row.record_type === "business_applications" && isObject(f.business_applications) && typeof f.business_applications.value === "number") return { label: "Business applications", value: count(f.business_applications.value) };
  if (row.record_type === "county_gdp" && isObject(f.current_dollar_gross_domestic_product)) {
    const gdp = f.current_dollar_gross_domestic_product;
    if (gdp.status === "reported" && typeof gdp.value === "number" && gdp.unit === "Thousands of dollars") return { label: "GDP, current dollars", value: compactMoney.format(1000 * gdp.value) };
  }
  if (row.record_type === "police_reported_index_offenses" && isObject(f.counts) && typeof f.counts.Total === "number") return { label: "Police-reported index offenses", value: count(f.counts.Total) };
  const description = info[row.record_type ?? ""];
  if (description && field(row, description[0])) return { label: description[1], value: field(row, description[0]) };
  return { label: "Publisher record ID", value: row.source_record_id ?? "Not stated" };
}

function renderField(value: unknown, key: string): string {
  if (value === null || value === undefined) return '<span class="muted">Not stated</span>';
  if (typeof value === "string") {
    if (value.startsWith("https://")) return externalLink(value, "Open " + labelFor(key).replace(/ URL$/i, "")) || html(value);
    return html(value);
  }
  if (typeof value === "number") return /(?:year|_id|_code)$/.test(key) ? String(value) : number.format(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.length ? `<ul>${value.map((item) => `<li>${renderField(item, key)}</li>`).join("")}</ul>` : '<span class="muted">None listed</span>';
  if (isObject(value)) {
    if ("stars" in value) {
      const rated = typeof value.stars === "number" ? `${value.stars} of 5 stars` : "Not rated";
      return html([rated + (value.lowered_by_cms === true ? ", lowered by CMS" : ""), value.cms_reason].filter(Boolean).join(". "));
    }
    // A measured value stays visible while its field locator, footnotes and other metadata can expand.
    if ("value" in value && typeof value.unit === "string") {
      const { value: amount, unit, ...metadata } = value;
      const rendered = amount === null ? (typeof metadata.status === "string" && metadata.status !== "reported" ? html(labelFor(metadata.status)) : "Not reported") : renderField(amount, key);
      const shown = `${rendered} ${html(unit)}`;
      return Object.keys(metadata).length ? `<details class="rr-measured"><summary>${shown}</summary>${fieldList(metadata)}</details>` : shown;
    }
    return fieldList(value);
  }
  return "";
}
function fieldList(fields: Record<string, unknown>): string {
  return `<dl class="rr-fields">${Object.entries(fields).map(([key, value]) => `<div><dt>${html(labelFor(key))}</dt><dd>${renderField(value, key)}</dd></div>`).join("")}</dl>`;
}
export function sourceCredit(source: SourceRow) {
  const publication = externalLink(source.url, source.title);
  const credit = html(source.attribution ?? source.publisher);
  return `<div><strong>${credit}</strong> · ${publication} · ${externalLink(source.reuse_evidence_url, "Reuse terms")}</div>`;
}
function relatedView(track: string | undefined, sourceId: string | undefined) {
  if (track?.startsWith("hospital-") || track === "drug-pricing-340b-remedy" || track === "drug-pricing-340b-disclosures" || track === "drug-pricing-340b-dsh") {
    return `<a href="${base}?view=hospitals">Explore hospital reporting</a>`;
  }
  if (track === "business-economy") return `<a href="${base}?view=comparisons">Compare two counties</a>`;
  if (track === "healthcare-finance") return `<a href="${base}?view=finances">Explore hospital finances</a>`;
  if (sourceId === "cms-hospital-hai-2026-11") return `<a href="${base}?view=infections">Compare hospital infections</a>`;
  return "";
}
const homeLink = `<a href="${base}">Data Commons</a>`;
function missingResult(row: Row) {
  if (row.status !== "suppressed" && row.status !== "unavailable") return "";
  const listed = Array.isArray(row.fields.footnotes) ? row.fields.footnotes.map(String) : [];
  const notes = listed.length ? listed : field(row, "footnote").split(",").map((n) => n.trim()).filter((n) => n && n !== "-");
  const texts = notes.map((n) => footnoteText(row.source_id, n));
  const reason = texts.length && texts.every(Boolean) ? texts.join(" ")
    : row.record_type === "plan-county-enrollment" || row.record_type === "employer-plan-enrollment"
      ? "CMS prints * when a plan has 10 or fewer members in the county, including none, so the number is not published." : undefined;
  const fallback = row.status === "suppressed" ? "The publisher withheld this result." : "The reviewed release has no result for this record.";
  const label = (notes.length === 1 ? "footnote " : "footnotes ") + notes.join(" and ");
  const footnote = !notes.length ? "" : texts.every(Boolean) ? externalLink("https://data.cms.gov/provider-data/topics/hospitals/about-data", "CMS " + label)
    : "Publisher " + html(label);
  return `<p>${html(reason ?? fallback)} A missing result does not count as zero.${footnote ? " " + footnote : ""}</p>`;
}
export function recordDetail(row: Row, source: SourceRow, selection: Selection, backLink?: { href: string; label: string }) {
  const title = recordTitle(row), h = highlight(row);
  const back = { ...selection, id: undefined };
  const counted = patientGroup(row.source_id, row.fields.measure_id);
  const shownFields = withFootnoteWords(row.source_id, row.fields);
  // The reporting view already supplies its own hospital navigation. For direct
  // record links, decide from the published row, even if the URL has no track.
  const hospital = row.track.startsWith("hospital-") || row.source_id.startsWith("cms-hospital-")
    || row.source_id === "hrsa-340b-hospitals";
  const destinations = hospital && !backLink ? hospitalNavigation("records", selection.county_fips) : "";
  const inventory = row.track === "hospital-price-extracts" && row.record_type === "hospital-price-extract-inventory";
  const extractActions = inventory && row.status === "reported" ? [
    externalLink(field(row, "full_extract_url"), "Download full extract"),
    externalLink(field(row, "hospital_source_url"), "View hospital source"),
  ].join("") : "";
  const scopeNote = row.record_type === "340b-opps-remedy-payment"
    ? "This amount describes the historical Medicare payment remedy. See HRSA registrations for current 340B participation."
    : row.record_type === "340b-hospital-disclosure" ? "Hospital and county links identify where this disclosure is relevant. The amount and narrative apply to the reporting organization or scope named below."
    : "";
  // A filing that cannot be used as filed, or that covers more than its name suggests, says so beside its amount.
  const cautions = [field(row, "rate_note"), field(row, "repeat_note"), field(row, "filer_scope")].filter(Boolean);
  return { status: 200, title, content: `<div class="rr-view"><p class="record-kind">${homeLink} · ${backLink ? `<a href="${html(backLink.href)}">${html(backLink.label)}</a>` : `<a data-results-back href="${html(pageUrl(back))}#record-${encodeURIComponent(row.id)}">Back to records</a>`}</p>
    <h1>${html(title)}</h1><p class="rr-meta">${nav({ track: row.track }, recordTrackLabel(row.track))} · ${html(labelFor(row.record_type ?? "record"))} · ${html(period(row))}${row.county_fips ? " · " + html(countyFull(row.county_fips)) : ""}</p>
    ${field(row, "measure_label", "industry_title") && field(row, "measure_label", "industry_title") !== h.label ? `<p class="rr-meta">${html(field(row, "measure_label", "industry_title"))}</p>` : ""}
    <div class="rr-result"><span>${html(h.label)}</span><strong>${html(h.value)}</strong></div>
    ${counted ? `<p>Who is counted: ${html(counted.text)}</p>` : ""}
    ${cautions.map((text) => `<p class="rr-caution">${html(text)}</p>`).join("")}
    ${missingResult(row)}
    ${extractActions ? `<div class="hospital-actions">${extractActions}</div>
      <p>The standardized extract covers ${html(field(row, "file_scope_name") || "the hospital or campus named by Hospital Ledger")}. The hospital’s original file may cover additional locations.</p>` : ""}
    ${scopeNote ? `<p class="rr-meta">${html(scopeNote)}</p>` : ""}
    ${destinations}
    <section aria-label="Publisher evidence" class="rr-evidence">${sourceCredit(source)}<p>${externalLink(row.source_url, "Original record")} · ${html(row.source_locator ?? "")}</p></section>
    ${hospital ? "" : relatedView(row.track, row.source_id)}
    ${inventory ? `<details class="rr-details"><summary>Technical fields</summary>${fieldList(shownFields)}</details>` : `<h2>Record fields</h2>${fieldList(shownFields)}`}
    <details class="rr-details"><summary>Record identifiers and coverage</summary>${fieldList({ source_record_id: row.source_record_id, subject_id: row.subject_id, subject_type: row.subject_type, county_fips: row.county_fips, period_start: row.period_start, period_end: row.period_end, record_status: row.status, source_loaded: source.loaded })}</details>
    <p class="rr-links">${row.subject_id ? nav({ subject_id: row.subject_id }, "All records for this subject") + " · " : ""}<a href="${html(dataUrl({ id: row.id }))}">Record JSON</a></p></div>` };
}

async function herdComparison(db: CommonsDb) {
  const result = await reviewedRecords(db, new URLSearchParams({ track: "research-funding", source_id: herdSource, record_type: "research-expenditures", size: "200" }));
  if (result.next_after) return "";
  const years = result.records.map((r) => r.fields.institution_fiscal_year).filter((year): year is number => typeof year === "number" && Number.isInteger(year));
  if (!years.length) return "";
  const year = Math.max(...years);
  const institutions = result.records.filter((r) => r.fields.institution_fiscal_year === year);
  const rows = institutions.map((r) => ({
    id: r.id, subject: r.subject_id, name: recordTitle(r),
    total: r.status === "reported" && typeof r.fields.total_rd_expenditures_usd === "number" ? r.fields.total_rd_expenditures_usd : null,
    federal: r.status === "reported" && typeof r.fields.federally_financed_rd_expenditures_usd === "number" ? r.fields.federally_financed_rd_expenditures_usd : null,
  })).sort((a, b) => (b.total ?? -1) - (a.total ?? -1));
  if (rows.length < 2 || rows.length > 24 || new Set(rows.map((r) => r.subject)).size !== rows.length) return "";
  const max = Math.max(0, ...rows.flatMap((r) => [r.total ?? 0, r.federal ?? 0]));
  if (!max) return "";
  const dollars = (value: number | null) => value === null ? "Not reported" : compactMoney.format(value);
  const source = result.sources[0]!;
  return `<section class="rr-chart rr-research"><p class="record-kind">From the records</p><h2>University R&amp;D spending</h2><p class="rr-meta">Institution fiscal year ${year} · ${rows.length} reviewed institutions</p>
    <div class="rr-key"><span>Total R&amp;D</span><span>Federally financed portion</span></div>
    <ul class="rr-rd">${rows.map((r) => `<li>${nav({ id: r.id }, r.name)}<div class="rr-rd-bar"><svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect width="${100 * (r.total ?? 0) / max}" height="10" class="rr-total"/><rect width="${100 * (r.federal ?? 0) / max}" height="10" class="rr-federal"/></svg></div>
    <div class="rr-amounts"><strong>${dollars(r.total)} total</strong><span>${dollars(r.federal)} federal</span></div></li>`).join("")}</ul>
    <p class="rr-meta">${externalLink(source.url, source.attribution ?? `${source.publisher}, ${source.title}`)}</p>
    <p>${nav({ track: "research-funding", source_id: herdSource, record_type: "research-expenditures" }, "View university R&D records")}</p></section>`;
}

const option = (value: string, label: string, current: string | undefined) => `<option value="${html(value)}"${value === current ? " selected" : ""}>${html(label)}</option>`;
function filterForm(selection: Selection, sources: SourceRow[]) {
  const scope = sources.filter((s) => !selection.track || selection.track === s.track);
  const titles = new Map<string, Set<string>>();
  for (const source of scope) {
    const names = titles.get(source.source_id) ?? new Set<string>();
    names.add(sourceLabel(source));
    titles.set(source.source_id, names);
  }
  const hidden = (["track", "record_type", "subject_id", "hospital_links"] as const).filter((key) => selection[key]).map((key) => `<input type="hidden" name="${key}" value="${html(selection[key]!)}">`).join("");
  const counties = Object.entries(countyNames).sort((a, b) => a[1].localeCompare(b[1]));
  return `<form class="rr-form" action="${base}" method="get"><input type="hidden" name="view" value="records">${hidden}
  <label><span id="rr-source_id-label">Source</span><select name="source_id" aria-labelledby="rr-source_id-label">${option("", "All sources", selection.source_id)}${[...titles].map(([id, names]) => option(id, [...names].join(" / "), selection.source_id)).join("")}</select></label>
  <label><span id="rr-county_fips-label">County</span><select name="county_fips" aria-labelledby="rr-county_fips-label">${option("", "All counties", selection.county_fips)}${counties.map(([code, name]) => option(code, name, selection.county_fips)).join("")}</select></label>
  <label><span id="rr-status-label">Record status</span><select name="status" aria-labelledby="rr-status-label">${option("", "All statuses", selection.status)}${statuses.map((s) => option(s, labelFor(s), selection.status)).join("")}</select></label>
  <button class="button primary" type="submit">Apply filters</button></form>`;
}
export function listingItem(row: Row, selection: Selection, href = pageUrl({ ...selection, id: row.id })) {
  const h = highlight(row);
  const service = field(row, "code") ? [field(row, "code_type"), field(row, "code"), field(row, "setting"), field(row, "billing_class")].filter(Boolean).join(" · ") : "";
  // Contracts of entities outside the region also name where the entity is registered.
  const entityPlace = [field(row, "entity_city_as_reported"), field(row, "entity_state")].filter(Boolean).join(", ");
  const measure = row.record_type === "340b-contract-pharmacy" ? [field(row, "facility_name_as_reported") + (entityPlace ? ` (${entityPlace})` : ""), field(row, "pharmacy_city_as_reported")].filter(Boolean).join(" · ")
    : row.record_type === "340b-registration" ? [field(row, "id_340b"), field(row, "city_as_reported")].filter(Boolean).join(" · ")
    : field(row, "measure_label", "industry_title", "condition", "description") || service || labelFor(row.record_type ?? "record");
  const context = [measure !== h.label ? measure : "", patientGroup(row.source_id, row.fields.measure_id)?.short ?? "", field(row, "filing_organization", "applicant_as_filed", "ownership",
    "provider_control_type", "subject_name", "issuer_name", "street_address"),
    row.subject_type !== "county" && row.county_fips ? countyLabel(row.county_fips) : "",
    (row.subject_type === "facility" && hospitalClosedLabel(row.subject_id)) || ""].filter(Boolean);
  const flag = row.fields.usable_for_rates === false ? "Rate withheld"
    : row.fields.passes_hours_screen === false ? "Use rate with caution"
    : row.fields.counts_in_totals === false ? "Repeats another report" : "";
  const contract = row.fields.contract_id;
  const identifier = row.record_type !== "340b-contract-pharmacy" ? ""
    : typeof contract === "number" || (typeof contract === "string" && contract) ? "Contract ID " + contract
    : field(row, "pharmacy_id") ? "Pharmacy ID " + field(row, "pharmacy_id") : "";
  return `<li id="record-${html(row.id)}" tabindex="-1"><div><a class="rr-title" href="${html(href)}">${html(recordTitle(row))}</a><span class="rr-meta">${context.map(html).join(" · ")}</span></div>
  <div class="rr-highlight"><b>${html(h.value)}</b><span>${html(h.label)}</span></div><span class="rr-period">${identifier ? `<strong class="rr-id">${html(identifier)}</strong>` : ""}${html(period(row))}${row.status !== "reported" ? `<strong>${html(labelFor(row.status ?? ""))}</strong>` : ""}${flag ? `<strong>${flag}</strong>` : ""}</span></li>`;
}

export async function recordsView(db: CommonsDb, params: URLSearchParams) {
  const selection: Selection = {};
  for (const key of selectionKeys) {
    const value = params.get(key);
    if (value) selection[key] = value;
  }
  const query = queryFor(selection);
  query.set("size", String(pageSize));
  if (selection.id) {
    // Record links keep the list cursor and filters for returning to the same page.
    const result = await reviewedRecords(db, new URLSearchParams({ id: selection.id, size: "1" }));
    return result.records[0] ? recordDetail(result.records[0], result.sources[0]!, selection) : { status: 404, title: "Record unavailable", content: `<h1>Record unavailable</h1><p>${nav({}, "Browse reviewed records")}</p>` };
  }
  const { sources } = await reviewSources(db);
  const tracks = [...new Set(sources.map((s) => s.track))];
  const matchingSources = sources.filter((s) => s.source_id === selection.source_id && (!selection.track || s.track === selection.track));
  const selectedSource = matchingSources.length === 1 ? matchingSources[0] : undefined;
  const selectedTrack = selection.track ?? selectedSource?.track;
  const dimension = !selectedTrack ? "track" : !selection.source_id && !selection.record_type ? "source_id" : !selection.county_fips ? "county_fips" : !selection.record_type ? "record_type" : "status";
  const hasHerd = sources.some((s) => s.track === "research-funding" && s.source_id === herdSource);
  const showHerd = hasHerd && !selection.subject_id && !selection.county_fips && !selection.status && !selection.record_type
    && (!selection.track || selection.track === "research-funding") && (!selection.source_id || selection.source_id === herdSource);
  // Source row counts are computed when the reviewed snapshot is loaded.
  const useSourceCounts = (dimension === "track" || dimension === "source_id") && !selection.county_fips && !selection.status && !selection.subject_id && !selection.record_type;
  const storedCounts = new Map<string, number>();
  if (useSourceCounts) {
    for (const source of sources) {
      if (selection.track && source.track !== selection.track || selection.source_id && source.source_id !== selection.source_id) continue;
      const key = source[dimension as "track" | "source_id"];
      storedCounts.set(key, (storedCounts.get(key) ?? 0) + source.row_count);
    }
  }
  const counts = useSourceCounts ? {
    count: [...storedCounts.values()].reduce((sum, value) => sum + value, 0), limited: false,
    buckets: [...storedCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([bucket, n]) => ({ bucket, n })),
  } : recordDistribution(db, query, dimension);
  const [page, distribution, herd] = await Promise.all([reviewedRecords(db, query), counts, showHerd ? herdComparison(db) : Promise.resolve("")]);
  const title = selectedSource ? sourceLabel(selectedSource) : selectedTrack ? recordTrackLabel(selectedTrack) : "Reviewed records";
  const scoped: Selection = { ...selection, after: undefined };
  const dims = { track: "topic", source_id: "source", county_fips: "county", record_type: "type", status: "status" };
  const buckets = distribution.buckets.map(({ bucket, n }) => {
    const source = dimension === "source_id" ? sources.find((s) => s.source_id === bucket && s.track === selectedTrack) : undefined;
    const label = !bucket ? "County not stated" : source ? sourceLabel(source) : dimension === "track" ? recordTrackLabel(bucket) : dimension === "county_fips" ? countyLabel(bucket) : labelFor(bucket);
    return { bucket, label, value: n, href: bucket && selection[dimension] !== bucket ? pageUrl({ ...scoped, [dimension]: bucket }) : undefined };
  });
  const maxBucket = Math.max(1, ...buckets.map((b) => b.value));
  const meters = (rows: typeof buckets) => `<ul class="viz-meters rr-meters">${rows.map((b) => `<li>${b.href ? `<a href="${html(b.href)}">${html(b.label)}</a>` : `<span>${html(b.label)}</span>`}
      <svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="rr-track" width="100" height="6"/><rect class="rr-federal" width="${100 * b.value / maxBucket}" height="6"/></svg><b>${count(b.value)}</b></li>`).join("")}</ul>`;
  const hospital = (b: typeof buckets[number]) => dimension === "track" && b.bucket?.startsWith("hospital-");
  const hospitalRows = buckets.filter(hospital);
  const others = buckets.filter((b) => !hospital(b));
  const groupChart = buckets.length > 1 ? `<section class="rr-chart"><h2>Records by ${dims[dimension]}</h2>
    ${others.length ? meters(others) : ""}
    ${hospitalRows.length ? `<h3>Hospital reporting</h3>${meters(hospitalRows)}` : ""}</section>` : "";
  const total = count(distribution.count) + (distribution.limited ? "+" : "");
  const tags = [selection.county_fips ? countyFull(selection.county_fips) : "", selection.status ? labelFor(selection.status) : "", selection.record_type ? labelFor(selection.record_type) : "", selection.subject_id ?? ""].filter(Boolean);
  const listingSources = selectedSource ? [selectedSource] : page.sources;
  const top = `<p class="record-kind">${homeLink}${selectedTrack || tags.length ? " · " + nav({}, "Reviewed records") : ""}${selectedTrack && selectedSource ? " · " + nav({ track: selectedTrack }, recordTrackLabel(selectedTrack)) : ""}</p>`;
  const linkedSource = selectedSource?.source_id ?? (selectedTrack === "health-measures" && sources.some((s) => s.source_id === "cms-hospital-hai-2026-11") ? "cms-hospital-hai-2026-11" : undefined);
  const topics = tracks.length > 1 && (!groupChart || dimension !== "track") ? `<details class="rr-change"><summary>Change topic</summary><nav aria-label="Record topics" class="rr-topics">${tracks.map((t) => `<a href="${html(pageUrl({ track: t }))}"${selectedTrack === t ? ' aria-current="page"' : ""}>${html(recordTrackLabel(t))}</a>`).join("")}</nav></details>` : "";
  return { status: 200, title, content: `<div class="rr-view">${top}<h1>${html(title)}</h1>
    <p class="rr-summary"><strong>${total}</strong> reviewed ${distribution.count === 1 ? "record" : "records"}${!selectedTrack && !tags.length ? ` · ${sources.length} sources · ${tracks.length} topics` : ""}${tags.length ? " · " + tags.map(html).join(" · ") : ""}</p>
    ${selection.hospital_links && selectedTrack === "drug-pricing-340b-disclosures" ? "<p>County and hospital filters include linked filings. Each disclosure appears once, with the amount for its stated reporting scope.</p>" : ""}
    ${groupChart || herd ? `<div class="rr-charts">${selectedTrack === "research-funding" ? herd + groupChart : groupChart + herd}</div>` : ""}
    ${relatedView(selectedTrack, linkedSource)}${topics}${filterForm(selection, sources)}
    <section class="rr-listing"><div class="rr-heading"><h2>${selection.after ? "More records" : "Records"}</h2>${page.records.length ? `<span><a href="${html(dataUrl(selection, true))}">Download this page as CSV</a> · <a href="${html(dataUrl(selection))}">Page JSON</a></span>` : ""}</div>
    ${listingSources.length ? `<details class="rr-details"><summary>Publisher sources and reuse terms (${listingSources.length})</summary>${listingSources.map(sourceCredit).join("")}</details>` : ""}
    ${page.records.length ? `<ul class="rr-list">${page.records.map((row) => listingItem(row, selection)).join("")}</ul>` : selection.after ? "<p>No records follow this position.</p>" : `<p>No records match these filters. ${nav({}, "Clear filters")}</p>`}
    ${page.next_after || selection.after ? `<nav class="rr-paging" aria-label="Record pages">${selection.after ? nav(scoped, "First page") : ""}${page.next_after ? nav({ ...scoped, after: page.next_after }, "Next records →") : ""}</nav>` : ""}</section>
    </div>` };
}
