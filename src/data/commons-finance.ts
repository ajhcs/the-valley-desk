// Hospital finances in the data commons: a hub that starts from the reporting entity, and a
// profile per IRS filing organization. IRS amounts cover the whole filing organization; CMS
// amounts cover one Medicare provider number, which can include several campuses. The two are never joined or shown as one kind of figure.
import { externalLink, html } from "../ingest/public-directory-ui";
import irsFilings from "../../scripts/regional-data/irs-990/filings.json" with { type: "json" };
import irsRoster from "../../scripts/regional-data/irs-990/roster.json" with { type: "json" };
import unverifiedPaper from "../../scripts/regional-data/irs-990/unverified-paper-periods.json" with { type: "json" };
import filerScope from "../../scripts/regional-data/irs-990/filer-scope.json" with { type: "json" };
import lineChanges from "../../scripts/regional-data/irs-990/line-changes.json" with { type: "json" };
import lineDescriptions from "../../scripts/regional-data/irs-990/line-descriptions.json" with { type: "json" };
import { changeFrom, compact, coverageGrid, rankedBars, sparkline, statTiles, trendChart, yearStrip, type GridCell, type Series } from "./commons-charts";
import { countyFull, countyLabel, countyNames, QueryError, toCsv } from "./commons-query";
import type { CommonsDb } from "./commons";
import { hospitalClosedLabel, hospitalName } from "./hospital-names";
import { costReportCounties, unresolvedFlag, type CostReportCounties } from "./commons-hospital-identity";

type Db = { prepare(sql: string): unknown };
type All = <T>(db: never, sql: string, ...args: unknown[]) => Promise<T[]>;
type View = { status: number; title: string; content: string };
type Filing = (typeof irsFilings)[number];
type Value = { measure_id: string; geo_id: string; period: string; other: string; value: number | null };

const dataset = "irs-990-hospital-filings";
const cmsReleases = ["2022", "2023", "2024"].map((year) => `cms-hospital-cost-report-${year}`);
export const cmsMetrics = new Map([
  ["net-patient-revenue", "Net patient revenue"],
  ["cost-of-charity-care", "Cost of charity care"],
  ["cost-of-uncompensated-care", "Cost of uncompensated care"],
  ["net-income-from-service-to-patients", "Net income from service to patients"],
  ["less-total-operating-expense", "Total operating expense"],
  ["total-assets", "Total assets"],
]);
const measure = (slug: string) => `${dataset}/${slug}`;
const benefitLines: [string, string][] = [
  ["financial-assistance", "Financial assistance at cost"],
  ["unreimbursed-medicaid", "Unreimbursed Medicaid"],
  ["health-professions-education", "Health professions education"],
  ["subsidized-health-services", "Subsidized health services"],
  ["research", "Research"],
  ["community-health-improvement", "Community health improvement"],
  ["cash-and-in-kind-contributions", "Cash and in-kind contributions"],
];
const headline = ["total-revenue", "total-expenses", "total-assets", "total-liabilities", "total-community-benefits"];

const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Jun 2024" for a fiscal period ending 2024-06-30. */
const ended = (date: string) => `${month[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const money = (v: number | null | undefined) => typeof v === "number" ? dollars.format(v) : "";
const percent = (part: number | null | undefined, whole: number | null | undefined) =>
  typeof part === "number" && typeof whole === "number" && whole !== 0 ? `${(Math.round((part / whole) * 1000) / 10).toFixed(1)}%` : "";

/** One return per fiscal period end: the one no later return replaces, preferring an amended return, otherwise the latest filed. */
function periods(filings: Filing[]) {
  const byEnd = new Map<string, Filing>();
  for (const filing of [...filings].sort((a, b) => a.return_id < b.return_id ? -1 : 1)) {
    const held = byEnd.get(filing.period_end);
    if (!held || Boolean(held.replaced_by) || (!filing.replaced_by && (filing.amended_return_marked || !held.amended_return_marked))) byEnd.set(filing.period_end, filing);
  }
  return [...byEnd.values()].sort((a, b) => a.period_end < b.period_end ? -1 : 1);
}

// Keep missing years as gaps and both periods when a filer changes its fiscal year end.
type FiscalPoint = { key: string; label: string; filing?: Filing };
function fiscalTimeline(series: Filing[], years: string[]) {
  const byYear = new Map<string, Filing[]>();
  for (const filing of series) {
    const year = filing.period_end.slice(0, 4);
    const entries = byYear.get(year);
    if (entries) entries.push(filing);
    else byYear.set(year, [filing]);
  }
  return years.flatMap<FiscalPoint>((year) => {
    const entries = byYear.get(year);
    return entries ? entries.map((filing) => ({
      key: filing.period_end,
      label: entries.length > 1 ? ended(filing.period_end) : year,
      filing,
    })) : [{ key: year + "-12-31", label: year }];
  });
}

const roles = [
  ["hospital-operator", "Hospital operators", "hospital operator"],
  ["parent-system", "Health systems that own hospital operators", "health system parent"],
  ["university", "Universities", "university"],
] as const;
// A university's return is shown under the university's name, with what it covers, never as a hospital's or a health system's.
type Scope = { ein: string; display_name?: string; flag?: string; reader_text?: string };
const scopeOf = new Map((filerScope as Scope[]).filter((s) => s.flag).map((s) => [s.ein, s]));
const roleOf = new Map(irsRoster.map((s) => [s.ein, s.role]));
const outsideRegion = new Set(irsRoster.filter((s) => s.files_outside_region).map((s) => s.ein));
const filers = [...new Map(irsFilings.map((f) => [f.ein, f.name])).entries()].map(([ein, name]) => {
  const returns = irsFilings.filter((f) => f.ein === ein);
  const latest = periods(returns).at(-1)!;
  return { ein, name: scopeOf.get(ein)?.display_name ?? (latest.name || name), returns, latest, role: roleOf.get(ein)!, outside: outsideRegion.has(ein) };
}).sort((a, b) => roles.findIndex(([r]) => r === a.role) - roles.findIndex(([r]) => r === b.role) || a.name.localeCompare(b.name));
const outsideFlag = '<strong class="identity-flag">Files for hospitals outside the region too</strong>';
const scopeFlag = (ein: string) => scopeOf.has(ein) ? `<strong class="identity-flag">${html(scopeOf.get(ein)!.flag!)}</strong>` : "";

const marksOf = (filing: Filing) => {
  const [start, end] = [filing.period_start, filing.period_end].map((d) => Date.parse(d));
  const months = Math.round((end - start + 86400000) / 2629800000);
  return months < 12 ? `Short year, ${months} months` : "";
};
type Change = { return_id: string; period_end: string; previous_period_end: string; explanation: string };
const restatedBy = new Map((lineChanges.restated_opening as (Change & { previous_closing_assets: number; opening_assets: number })[]).map((r) => [r.return_id, r]));
const jumpsBy = new Map<string, (Change & { line: string; previous: number; current: number; times: number })[]>();
for (const jump of lineChanges.jumps as (Change & { line: string; previous: number; current: number; times: number })[]) (jumpsBy.get(jump.return_id) ?? jumpsBy.set(jump.return_id, []).get(jump.return_id)!).push(jump);
const jumpLine: Record<string, string> = { "charity-care-and-medicaid": "Charity care and Medicaid together", "total-community-benefits": "Total community benefits" };
/** Marks for a return whose opening assets were restated, or whose Schedule H lines moved more than twofold, each with the filer's own reason or "Filer gives no reason". */
const changeMarks = (filing: Filing) => {
  const marks: string[] = [];
  const restated = restatedBy.get(filing.return_id);
  if (restated) marks.push(`Opening assets restated: ${money(restated.previous_closing_assets)} at ${ended(restated.previous_period_end)}, reopened at ${money(restated.opening_assets)}. ${restated.explanation}`);
  for (const jump of jumpsBy.get(filing.return_id) ?? []) marks.push(`${jumpLine[jump.line] ?? jump.line} ${jump.times > 1 ? "rose" : "fell"} from ${compact(jump.previous, "USD")} to ${compact(jump.current, "USD")} (${jump.times}×) since ${ended(jump.previous_period_end)}. ${jump.explanation}`);
  return marks.map((m) => `<br><span class="finance-change">${html(m)}</span>`).join("");
};
const lineTable = `<details class="finance-source"><summary>What each line counts</summary><div class="table-scroll"><table class="data-table"><thead><tr><th scope="col">Line</th><th scope="col">Where on the return</th><th scope="col">What it counts</th></tr></thead><tbody>${(lineDescriptions as { label: string; form: string; means: string }[]).map((l) => `<tr><th scope="row">${html(l.label)}</th><td>${html(l.form)}</td><td>${html(l.means)}</td></tr>`).join("")}</tbody></table></div></details>`;
const sourceForm = (filing: Filing) => filing.source_format === "pdf" ? "Verified scan" : "Electronic return";
const filingRecord = (commonsApi: string, filing: Filing) => `${commonsApi}/irs-990/filings?${filing.source_format === "pdf" ? "return_id" : "object_id"}=${encodeURIComponent(filing.return_id)}`;

const entityNote = `<div class="finance-entities">
  <section><h3>IRS Form 990 and Schedule H</h3><p><strong>The filing organization.</strong> One return per fiscal year from a tax-exempt organization, which can run several hospitals, clinics and other activities. Amounts cover the whole organization and are placed by its mailing county.</p></section>
  <section><h3>CMS hospital cost report</h3><p><strong>The reporting provider.</strong> CMS identifies a reporting provider by its certification number (CCN). A provider can report for several sites. The county shown is the provider’s county.</p></section>
</div>
<p class="muted">The two sources use different entities, periods and definitions. Their amounts are never added together.</p>`;

// A blank mailing county was not verified for that filing period: flag it rather than leave a gap.
const mailingUnverified = '<strong class="identity-flag">Not verified</strong>';
const allYears = [...new Set(irsFilings.map((f) => f.period_end.slice(0, 4)))].sort();
type Filer = { ein: string; name: string; returns: Filing[]; latest: Filing; role: string; outside: boolean };

/** A filer's fiscal years by the form of the return behind each. */
function yearCells(filer: Filer, href?: string) {
  const out: Record<string, GridCell> = {};
  for (const filing of periods(filer.returns)) {
    const year = filing.period_end.slice(0, 4);
    out[year] = { state: filing.source_format === "pdf" ? "scan" : "efile", amended: filer.returns.some((f) => f.period_end === filing.period_end && f.amended_return_marked), href, tip: `${filer.name}\nFiscal year ended ${ended(filing.period_end)} · ${sourceForm(filing)}${filing.amended_return_marked ? " · amended" : ""}` };
  }
  for (const period of (unverifiedPaper as { ein: string; unverified_tax_periods: string[] }[]).find((p) => p.ein === filer.ein)?.unverified_tax_periods ?? []) {
    const year = period.slice(0, 4);
    if (allYears.includes(year) && !out[year]) out[year] = { state: "unverified", tip: `${filer.name}\nTax period ${period.slice(0, 4)}-${period.slice(4)} · a paper return is indexed but its values are not verified, so none are shown` };
  }
  return out;
}

function valuesByReturn(rows: Value[]) {
  const table = new Map<string, Record<string, number | null>>();
  for (const row of rows) {
    const slug = row.measure_id.slice(dataset.length + 1);
    (table.get(row.other) ?? table.set(row.other, {}).get(row.other)!)[slug] = row.value;
  }
  return table;
}

type CmsReport = { measure_id: string; geo_id: string; name: string; county_fips: string; period: string; other: string; value: number | null; suppressed: number; review?: CostReportReview };
type CmsSource = { measure_id: string; id: string; source_url: string; notice: string; citation: string };
type Facility = { name: string; geoId: string; counties: Set<string>; reports: Map<string, CmsReport[]> };
const populations = new Map([
  ["all", "All available reports"],
  ["reported", "This measure in all three files"],
  ["complete", "All six measures in all three files"],
]);

// The reviewed history of the same reports carries what the yearly files leave out: amounts to check and blank patient revenue.
const historyMeasures: Record<string, string> = {
  "net-patient-revenue": "net-patient-revenue", "cost-of-charity-care": "charity-care-cost", "cost-of-uncompensated-care": "uncompensated-care-cost",
  "net-income-from-service-to-patients": "patient-care-net-income", "less-total-operating-expense": "operating-expense", "total-assets": "total-assets",
};
// These marks describe why the historical projection has a blank. Older releases
// only identify missing revenue, so never infer whether CMS supplied an amount.
const excludedIncome = "The Desk excluded a filed amount";
const blankIncome = "CMS left this income field blank";
const missingRevenue = "Net patient revenue missing from this report";

export function incomeOmission(notes: readonly string[]) {
  if (notes.includes(excludedIncome)) return "excluded";
  if (!notes.includes(blankIncome) && (notes.includes(missingRevenue) || notes.includes("patient revenue not reported"))) return "unavailable";
  return "not_reported";
}

// An older annual release described only the reports that showed a loss. Correct that
// sentence in reader credits without altering the evidence returned by a source trace.
export function costReportCredit(dataset: string, notice: string): string {
  if (!/^regional:cms-hospital-cost-report-202[234]$/.test(dataset)) return notice;
  return notice.replace(
    "Where net patient revenue is blank the file still prints this figure (the expense as a loss); that figure is not revenue-based and the cost-report history table (regional:cms-hospital-cost-report-history) holds it as missing.",
    "When net patient revenue is missing, some reports show a loss equal to operating expense and others leave patient-care income blank. The annual file keeps any amount CMS reported. The Desk excludes these reports from patient-care income comparisons and leaves the income field blank in the cost-report history table.",
  );
}

/** What the review found for one report's amount. `check` keeps an amount out of rankings and changes; `withheld` means the file's amount has no revenue behind it. */
export type CostReportReview = { notes: string[]; check: boolean; withheld: boolean };
type ReviewedRow = { geo_id: unknown; period?: unknown; other?: unknown };
const reviewKey = (row: ReviewedRow) => JSON.stringify([row.geo_id, row.period, row.other]);

function reviewOf(marks: string): CostReportReview | undefined {
  const found: CostReportReview = { notes: [], check: false, withheld: false };
  for (const mark of marks.split(" · ")) {
    if (mark === "patient revenue not reported") { found.withheld = true; found.notes.push(missingRevenue); }
    else if (mark === excludedIncome || mark === blankIncome) found.notes.push(mark);
    else if (mark === "negative total assets as filed") found.notes.push("Negative as filed");
    else if (mark.startsWith("review: net patient revenue changed more than threefold")) { found.check = true; found.notes.push("Check: patient revenue changed more than threefold in a year"); }
    else if (mark === "review: negative net patient revenue as filed") { found.check = true; found.notes.push("Check: net patient revenue is negative as filed"); }
    else if (mark.startsWith("review: ")) {
      found.check = true;
      const state = mark.match(/PHC4[^:]*: (\d+)\)$/)?.[1];
      found.notes.push(state ? `State report gives ${compact(Number(state), "USD")} in patient revenue` : "Check: differs from the state report");
    }
  }
  return found.notes.length ? found : undefined;
}

/** Reviews of one yearly cost-report measure, by report. Empty when the history is not loaded. */
export async function costReportReviews(db: unknown, all: All, metric: string, county = "") {
  const slug = historyMeasures[metric];
  const rows = slug ? await all<ReviewedRow & { marks: string }>(db as never, `SELECT geo_id,period,other,marks FROM observations
    WHERE measure_id=?${county ? " AND county_fips=?" : ""} AND marks<>''`, `cms-hospital-cost-report-history/${slug}`, ...(county ? [county] : [])) : [];
  const reviews = new Map(rows.flatMap((row) => { const review = reviewOf(row.marks); return review ? [[reviewKey(row), review] as const] : []; }));
  return Object.assign((row: ReviewedRow) => reviews.get(reviewKey({ ...row, other: "report " + row.other })), { loaded: rows.length > 0 });
}

function periodDays(period: string) {
  const [start, end] = period.split("/");
  if (!start || !end) return null;
  const days = 1 + (Date.parse(end) - Date.parse(start)) / 86400000;
  return Number.isInteger(days) && days > 0 ? days : null;
}

// Never construct a complete report by borrowing a field from a different filing.
function reportKey(row: CmsReport) {
  return JSON.stringify([row.geo_id, row.measure_id.split("/")[0], row.period, row.other]);
}
const fullYear = (period: string) => { const days = periodDays(period); return days !== null && days >= 350 && days <= 380; };
const reported = (r: CmsReport) => !r.suppressed && typeof r.value === "number";

function providerChange(facility: Facility, fields: string[]) {
  const reports: CmsReport[] = [];
  for (const field of fields) {
    const rows = facility.reports.get(field);
    if (!rows?.length || !rows.every(reported)) return { reason: "Missing amount or report" };
    if (rows.length !== 1) return { reason: "Multiple reports in one file" };
    const row = rows[0]!;
    if (row.review?.check) return { reason: "An amount needs checking" };
    if (![365, 366].includes(periodDays(row.period) ?? 0)) return { reason: "Nonannual or unknown fiscal period" };
    const last = reports.at(-1);
    if (last && Date.parse(row.period.slice(0, 10)) - Date.parse(last.period.slice(11)) !== 86400000)
      return { reason: "Fiscal periods overlap or have a gap" };
    reports.push(row);
  }
  return { amount: reports.at(-1)!.value! - reports[0]!.value! };
}

function financeParams(params: URLSearchParams) {
  const metric = params.get("cms_metric") || "net-patient-revenue";
  const county = params.get("cms_county") || "";
  if (!cmsMetrics.has(metric)) throw new QueryError("Choose a CMS cost-report measure from the hospital finances page.");
  if (county && !Object.hasOwn(countyNames, county)) throw new QueryError("Choose one of the nine facility counties.");
  const cohort = params.get("cms_cohort") || "all";
  if (!populations.has(cohort)) throw new QueryError("Choose all reports, this measure in every file, or all six measures in every file.");
  return { metric, county, cohort };
}

/** The county decisions behind one cost report; null when the identity rows are not loaded. A report without a decision is unresolved. */
function reportCounty(identity: CostReportCounties | null, row: CmsReport) {
  if (!identity) return null;
  const decided = identity.reports.get(row.other);
  return { status: decided?.located?.status ?? "unresolved", located: decided?.located, filed: decided?.as_filed, provider: decided?.provider_file };
}

/** What a reader needs to see beside a facility's county: a filed or provider-file county that differs, sites in other counties, and any unresolved county. */
function facilityNotes(identity: CostReportCounties | null, facility: Facility) {
  if (!identity) return { notes: [] as string[], unresolved: false, profile: undefined as string | undefined };
  const notes = new Set<string>();
  let unresolved = false;
  for (const row of [...facility.reports.values()].flat()) {
    const county = reportCounty(identity, row)!;
    if (county.status === "unresolved") unresolved = true;
    if (county.filed && county.filed.decision !== "confirmed") notes.add(`Filed county ${county.filed.published_value ? "“" + county.filed.published_value + "”" : "blank"}`);
    if (county.provider?.decision === "conflicts") notes.add(`CMS provider file: ${county.provider.county_name || county.provider.county_fips}`);
  }
  const provider = identity.providers.get(facility.geoId.replace(/^facility:/, ""));
  if (provider && provider.counties.size > 1) notes.add(`Reports for sites in ${[...provider.counties].sort().join(", ")}`);
  return { notes: [...notes], unresolved, profile: provider?.profile };
}

async function comparisonData(db: Db, all: All, params: URLSearchParams) {
  const { metric, county, cohort } = financeParams(params);
  const fields = cmsReleases.map((dataset) => `${dataset}/${metric}`);
  const requested = cohort === "complete" ? cmsReleases.flatMap(id => [...cmsMetrics.keys()].map(key => id + "/" + key)) : fields;
  const marks = requested.map(() => "?").join(",");
  const [sources, reports, identity, review] = await Promise.all([
    all<CmsSource>(db as never, `SELECT m.id AS measure_id,d.id,d.source_url,d.citation,d.notice FROM measures m
      JOIN datasets d ON d.id=m.dataset_id WHERE m.id IN (${marks}) AND m.unit='USD' ORDER BY m.id`, ...requested),
    all<CmsReport>(db as never, `SELECT o.measure_id,o.geo_id,g.name,o.county_fips,o.period,o.other,o.value,o.suppressed
      FROM observations o JOIN geographies g ON g.id=o.geo_id WHERE o.measure_id IN (${marks})
      AND g.type='facility' AND o.sex='' AND o.race='' AND o.age=''${county ? " AND o.county_fips=?" : ""} ORDER BY o.geo_id,o.measure_id,o.period,o.other`, ...requested, ...(county ? [county] : [])),
    costReportCounties(db as unknown as CommonsDb),
    costReportReviews(db, all, metric, county),
  ]);
  for (const row of reports) {
    if (!fields.includes(row.measure_id)) continue;
    row.review = review(row);
    if (row.review?.withheld) row.value = null;
  }
  const sourceIds = new Set(sources.map((source) => source.measure_id));
  const displaySources = sources.filter(source => fields.includes(source.measure_id));
  const complete = new Map<string, Set<string>>();
  if (cohort === "complete") {
    for (const row of reports) {
      if (!reported(row) || !sourceIds.has(row.measure_id) || !row.other || !periodDays(row.period)) continue;
      const key = reportKey(row);
      if (!complete.has(key)) complete.set(key, new Set());
      complete.get(key)!.add(row.measure_id);
    }
  }
  const facilities = new Map<string, Facility>();
  for (const row of reports) {
    if (!sourceIds.has(row.measure_id) || !fields.includes(row.measure_id)) continue;
    let facility = facilities.get(row.geo_id);
    if (!facility) {
      facility = { name: row.name, geoId: row.geo_id, counties: new Set(), reports: new Map() };
      facilities.set(row.geo_id, facility);
    }
    facility.counties.add(countyLabel(row.county_fips));
    const series = facility.reports.get(row.measure_id);
    if (series) series.push(row);
    else facility.reports.set(row.measure_id, [row]);
  }
  const latest = displaySources.at(-1);
  // A CCN can have more than one report in one file. Give each its period and never select or sum them.
  const rankValue = (facility: Facility) => {
    const last = latest && facility.reports.get(latest.measure_id);
    return last?.length === 1 && reported(last[0]!) && !last[0]!.review?.check && fullYear(last[0]!.period) ? last[0]!.value! : -Infinity;
  };
  const sorted = [...facilities.values()].filter(f => cohort === "all" || fields.every(field =>
    f.reports.get(field)?.some(row => reported(row) && (cohort !== "complete" || complete.get(reportKey(row))?.size === cmsMetrics.size))
  )).sort((a, b) => rankValue(b) - rankValue(a) || a.name.localeCompare(b.name) || a.geoId.localeCompare(b.geoId));
  const values = sorted.flatMap(f => [...f.reports.values()].flat().filter(reported).map(r => r.value!));
  const lo = Math.min(0, ...values), hi = Math.max(0, ...values);
  const changes = new Map(sorted.map(f => [f.geoId, providerChange(f, fields)]));
  // A CCN can file multiple reports, including reports without a usable amount.
  const providersWithValue = sorted.filter((facility) => [...facility.reports.values()].some(
    (rows) => rows.some((row) => !row.suppressed && typeof row.value === "number")
  )).length;
  return { metric, county, cohort, candidates: facilities.size, sources: displaySources, sorted, providersWithValue, lo, hi, identity, changes };
}

async function facilityComparison(db: Db, all: All, paths: { commons: string; api: string }, params: URLSearchParams) {
  const commons = paths.commons;
  const { metric, county, cohort, candidates, sources, sorted, providersWithValue, lo, hi, identity, changes } = await comparisonData(db, all, params);
  const options = Object.entries(countyNames).sort((a, b) => a[1].localeCompare(b[1]));
  const form = `<form class="finance-controls" method="get" action="${commons}#facilities">
    <input type="hidden" name="view" value="finances">
    <label>Measure<select name="cms_metric">${[...cmsMetrics].map(([slug, text]) => `<option value="${slug}"${metric === slug ? " selected" : ""}>${text}</option>`).join("")}</select></label>
    <label>Facility county<select name="cms_county"><option value="">All nine counties</option>${options.map(([id, name]) => `<option value="${id}"${county === id ? " selected" : ""}>${html(name)}</option>`).join("")}</select></label>
    <label>Providers<select name="cms_cohort">${[...populations].map(([id, text]) => `<option value="${id}"${id === cohort ? " selected" : ""}>${text}</option>`).join("")}</select></label>
    <button type="submit" class="button primary">Compare</button></form>`;
  if (!sources.length) return `<section id="facilities" class="finance-compare"><h2>Hospital cost reports</h2>${form}<p>No CMS cost-report file is available for this measure.</p></section>`;
  const fileYear = (source: CmsSource) => source.id.slice(-4);
  const latest = sources.at(-1)!;
  const label = cmsMetrics.get(metric)!;
  const showAll = params.get("cms_rows") === "all";
  const displayed = showAll ? sorted : sorted.slice(0, 6);
  const comparison = new URLSearchParams({ cms_metric: metric });
  if (county) comparison.set("cms_county", county);
  if (showAll) comparison.set("cms_rows", "all");
  const download = new URLSearchParams({ cms_metric: metric });
  if (county) download.set("cms_county", county);
  const toggle = new URLSearchParams({ view: "finances", cms_metric: metric });
  if (county) toggle.set("cms_county", county);
  if (!showAll) toggle.set("cms_rows", "all");
  if (cohort !== "all") for (const params of [comparison, download, toggle]) params.set("cms_cohort", cohort);
  const paired = [...changes.values()].filter(change => change.amount !== undefined);
  const analysis = cohort === "all" ? "" : `<div class="finance-cohort"><strong>${sorted.length} of ${candidates} providers</strong> meet the rule in each CMS file from 2022 through 2024.
    ${cohort === "complete" ? "All six dollar measures must appear together on a report in each file. " : ""}
    All reports for qualifying providers remain visible. ${paired.length} have one reported amount in each of three consecutive 365- or 366-day periods.
    ${paired.length ? `From the first to last file, ${paired.filter(c => c.amount! > 0).length} increased, ${paired.filter(c => c.amount! < 0).length} decreased and ${paired.filter(c => c.amount === 0).length} were unchanged.` : ""}</div>`;
  const position = (value: number) => hi === lo ? 0 : Math.round(1000 * (value - lo) / (hi - lo)) / 10;
  const bar = (value: number) => `<svg class="finance-meter" viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true"><line class="finance-track" x2="100" y1="2.5" y2="2.5"/><line class="finance-amount${value < 0 ? " negative" : ""}" x1="${position(0)}" x2="${position(value)}" y1="2.5" y2="2.5"/>${lo < 0 ? `<path class="finance-zero" d="M${position(0)} 0v5"/>` : ""}</svg>`;
  function reportCell(source: CmsSource, facility: Facility) {
    const values = facility.reports.get(source.measure_id) ?? [];
    const year = fileYear(source);
    return `<td><span class="finance-mobile-year" aria-hidden="true">${year} file</span>${values.length ? values.map((row) => {
      const omission = incomeOmission(row.review?.notes ?? []);
      const empty = omission === "excluded" ? "Excluded by the Desk" : omission === "unavailable" ? "Unavailable in this review" : "Not reported";
      const exact = row.suppressed ? "Suppressed" : row.value === null ? empty : money(row.value);
      const raw = new URLSearchParams({ measure: source.measure_id, geo_id: row.geo_id, period: row.period, other: row.other });
      raw.set("from_finances", comparison.toString());
      const description = `${hospitalName(facility.geoId, facility.name).name}, ${label}, ${exact}, period ${row.period.replace("/", " to ")}, CMS report ${row.other}`;
      const [begin, end] = row.period.split("/");
      const days = periodDays(row.period);
      const period = (begin && end ? `${ended(begin)}–${ended(end)}` : row.period) + (days && !fullYear(row.period) ? ` · ${days < 365 ? "Short" : "Long"} period (${days} days)` : "");
      return `<div class="finance-value"><a href="${commons}?${html(raw.toString())}" title="${html(description)}" aria-label="${html(description)}">${typeof row.value === "number" && !row.suppressed ? compact(row.value, "USD") : exact}</a>
        ${typeof row.value === "number" && !row.suppressed ? bar(row.value) : ""}<small>${html(period)}</small>${(row.review?.notes ?? []).map((note) => `<small><strong class="identity-flag">${html(note)}</strong></small>`).join("")}${reportCounty(identity, row)?.status === "unresolved" ? `<small>${unresolvedFlag}</small>` : ""}</div>`;
    }).join("") : '<span class="finance-missing">No report</span>'}</td>`;
  }
  const table = `<table class="finance-matrix" data-files="${sources.length}" aria-labelledby="cms-matrix-title"><thead><tr><th scope="col">Reporting provider</th>${sources.map((source) => `<th scope="col">${fileYear(source)} file</th>`).join("")}</tr></thead>
    <tbody>${displayed.map((facility) => {
      const ccn = facility.geoId.replace(/^facility:/, "");
      const { notes, unresolved, profile } = facilityNotes(identity, facility);
      const id = profile ? `<a href="${commons}?${html(new URLSearchParams({ view: "hospital-coverage", site: profile }).toString())}#site-checklist">CCN ${html(ccn)}</a>` : `CCN ${html(ccn)}`;
      const change = changes.get(facility.geoId)!;
      const shown = hospitalName(facility.geoId, facility.name), closed = hospitalClosedLabel(facility.geoId);
      const delta = cohort === "all" ? "" : `<small>${change.amount === undefined ? "Change unavailable · " + change.reason : "2022–24 change " + (change.amount > 0 ? "+" : "") + money(change.amount)}</small>`;
      return `<tr${unresolved ? ' data-county="unresolved"' : ""}><th scope="row">${html(shown.name)}<small>${id} · ${html([...facility.counties].join(", "))}${closed ? ` · ${closed}` : ""}</small>${shown.filedAs ? `<small>Filed as ${html(shown.filedAs)}</small>` : ""}${delta}${notes.length || unresolved ? `<small>${unresolved ? unresolvedFlag + (notes.length ? " · " : "") : ""}${html(notes.join(" · "))}</small>` : ""}</th>${sources.map((source) => reportCell(source, facility)).join("")}</tr>`;
    }).join("")}</tbody></table>`;
  const sourcesNote = `<details class="finance-source"><summary>Source files and reporting periods</summary><p>Each amount links to its report and fiscal period. Bars share one dollar scale. Providers with a single report and a published amount in the ${fileYear(latest)} file lead the list, from highest to lowest. Providers follow without a rank when that amount is marked for checking or its report covers fewer than 350 or more than 380 days. When net patient revenue is missing, the Desk excludes patient-care income from the comparison. “Excluded by the Desk” identifies a filed amount. “Unavailable in this review” means the review did not distinguish a filed amount from a blank. Use review_note in the comparison download to check the reason. Multiple reports for one CCN in a file appear separately.${identity ? ` County decisions include the filed county, CMS provider-file county and reviewed address. “County unresolved” means no reviewed record confirms the county. <a href="${paths.api}/institutions?format=csv&amp;kind=financial_reporter">County decisions CSV</a>` : ""}</p><ul>${sources.map((s) => `<li>${externalLink(s.source_url, "CMS " + fileYear(s) + " file")} · <a href="${commons}?measure=${encodeURIComponent(s.measure_id)}&amp;sort=value">All report values</a><p>${html(s.citation)} ${html(costReportCredit(s.id, s.notice))}</p></li>`).join("")}</ul></details>`;
  return `<section class="finance-compare" id="facilities" aria-labelledby="cms-title"><h2 class="sr-only" id="cms-title">Hospital cost reports</h2>${form}
    <div class="finance-matrix-heading"><h3 id="cms-matrix-title">${county ? html(countyFull(county)) + " · " : ""}${label}</h3><span>Nominal USD · <a href="${paths.api}/hospital-finances?${html(download.toString())}&amp;format=csv">CSV</a> · <a href="${paths.api}/hospital-finances?${html(download.toString())}">JSON</a></span></div>
    ${analysis}${sorted.length ? `<p class="finance-scope">${sorted.length} reporting ${sorted.length === 1 ? "provider (CCN)" : "providers (CCNs)"} · ${providersWithValue} with a reported amount in at least one file.</p>${table}` : '<p>No facility reports match this selection. Try all available reports.</p>'}
    ${sorted.length > 6 ? `<a class="finance-toggle" href="${commons}?${html(toggle.toString())}#facilities">${showAll ? "Show first 6 providers" : `Show all ${sorted.length} providers`}</a>` : ""}${sourcesNote}</section>`;
}

async function hub(db: Db, all: All, paths: { commons: string; api: string }, reviewedCounties: { fips: string; name: string }[], params: URLSearchParams): Promise<View> {
  const wanted = ["total-revenue", "total-expenses", "total-community-benefits"].map(measure);
  const [rows, cms] = await Promise.all([
    all<Value>(db as never, `SELECT measure_id,geo_id,period,other,value FROM observations WHERE measure_id IN (${wanted.map(() => "?").join(",")})`, ...wanted),
    facilityComparison(db, all, paths, params),
  ]);
  const values = valuesByReturn(rows);
  const years = allYears;
  const lines = filers.map((filer) => {
    const series = periods(filer.returns);
    const latest = values.get(filer.latest.return_id) ?? {};
    const revenue = latest["total-revenue"], expenses = latest["total-expenses"], benefits = latest["total-community-benefits"];
    const path = fiscalTimeline(series, years).map(({ filing }) => filing ? values.get(filing.return_id)?.["total-revenue"] ?? null : null);
    return { filer, series, revenue, expenses, benefits, path };
  });
  const href = (ein: string) => `${paths.commons}?view=finances&filer=${ein}`;
  const row = ({ filer, revenue, expenses, benefits, path }: (typeof lines)[number]) => `<tr><th scope="row"><a href="${href(filer.ein)}">${html(filer.name)}</a><span class="muted"> EIN ${filer.ein}</span>${filer.outside ? `<small>${outsideFlag}</small>` : ""}${scopeOf.has(filer.ein) ? `<small>${scopeFlag(filer.ein)}</small>` : ""}</th><td>${filer.latest.county_fips ? html(countyLabel(filer.latest.county_fips)) : mailingUnverified}</td><td class="nowrap">${ended(filer.latest.period_end)}</td><td class="num">${money(revenue)}</td><td>${sparkline(path, `${filer.name} total revenue by fiscal year`)}</td><td class="num">${typeof revenue === "number" && typeof expenses === "number" ? percent(revenue - expenses, revenue) : ""}</td><td class="num">${percent(benefits, expenses)}</td></tr>`;
  const table = roles.map(([role, title]) => {
    const group = lines.filter((line) => line.filer.role === role);
    return group.length ? `<h3>${title} <span class="muted">${group.length}</span></h3><div class="table-scroll"><table class="data-table finance-table">
    <thead><tr><th scope="col">Filing organization</th><th scope="col">Mailing county</th><th scope="col">Fiscal year ended</th><th scope="col" class="num">Total revenue</th><th scope="col">Revenue, ${years[0]}–${years.at(-1)}</th><th scope="col" class="num">Margin</th><th scope="col" class="num">Community benefit, share of expenses</th></tr></thead>
    <tbody>${group.map(row).join("")}</tbody></table></div>` : "";
  }).join("");
  const cells = (filer: Filer) => yearCells(filer, href(filer.ein) + "#filings");
  const grid = coverageGrid(filers.map((filer) => ({ name: filer.name, href: href(filer.ein), cells: cells(filer) })), years, {
    name: "Fiscal years with a return, by filing organization",
    caption: "Each square is a fiscal year ending in that calendar year. An empty column means no return is indexed for that year. Values come only from electronic returns and verified scans.",
  });
  return {
    status: 200, title: "Hospital finances",
    content: `<h1>Hospital finances</h1>
      <p class="lede finance-lede">Medicare cost reports cover providers. IRS returns cover filing organizations.</p>
      <nav class="finance-index" aria-label="Finance sections"><a href="#facilities">CMS cost reports</a><a href="#filers">IRS filers</a><a href="#coverage">Fiscal years</a></nav>
      ${cms}
      <section class="record-section" id="filers"><h2>IRS filing organizations</h2>
        ${params.get("cms_county") ? '<p class="finance-scope"><strong>All filing organizations</strong> · The facility county filter applies only to CMS cost reports.</p>' : ""}
        <p class="muted">${filers.length} organizations · ${irsFilings.length.toLocaleString("en-US")} reviewed returns · fiscal years ending ${years[0]}–${years.at(-1)}. Latest return per organization. Amounts cover the whole filing organization.</p>
        ${table}
      </section>
      <section class="record-section" id="coverage"><h2>Which fiscal years are available</h2>${grid}
        <details class="use-snippet"><summary>The same coverage as a list</summary><ul class="plain-list">${filers.map((filer) => `<li><a href="${href(filer.ein)}">${html(filer.name)}</a>${filer.outside ? " · " + outsideFlag : ""}${scopeOf.has(filer.ein) ? " · " + scopeFlag(filer.ein) : ""}: ${periods(filer.returns).map((f) => f.period_end.slice(0, 4)).join(", ")}</li>`).join("")}</ul></details>
      </section>
      <section class="record-section" id="facility-county"><h2>Start from a facility county</h2>
        <p>A hospital’s county can differ from the mailing county on the return.${reviewedCounties.length ? ` Schedule H Part V links are available for ${reviewedCounties.map((c) => `<a href="${paths.commons}?measure=${encodeURIComponent(measure("total-revenue"))}&facility_county=${c.fips}">${html(c.name)}</a>`).join(", ")}.` : ""} For other counties, start from the filing organization or the hospital facility.</p>
      </section>
      <details class="finance-source"><summary>Sources and definitions</summary>${entityNote}
      <p>Margin is revenue less expenses as a share of revenue.</p>
      <p class="data-source">Source files come from IRS Tax Exempt Organization Search and the CMS Hospital Provider Cost Report. Values retain their original amounts. <a href="${paths.commons}?view=measures&dataset=regional%3A${dataset}">Every IRS field</a>.</p></details>`,
  };
}

async function profile(db: Db, all: All, ein: string, paths: { commons: string; api: string }): Promise<View> {
  const filer = filers.find((f) => f.ein === ein);
  if (!filer) return { status: 404, title: "Filing organization not found", content: `<p>That EIN is not among the reviewed filing organizations. <a href="${paths.commons}?view=finances">See the hospital finances</a>.</p>` };
  const wanted = [...headline, ...benefitLines.map(([slug]) => slug)].map(measure);
  const rows = await all<Value>(db as never,
    `SELECT measure_id,geo_id,period,other,value FROM observations WHERE geo_id=? AND measure_id IN (${wanted.map(() => "?").join(",")})`, `filing-organization:${ein}`, ...wanted);
  const values = valuesByReturn(rows);
  const series = periods(filer.returns);
  const at = (filing: Filing, slug: string) => values.get(filing.return_id)?.[slug] ?? null;
  const timeline = fiscalTimeline(series, allYears);
  const withinHistory = timeline.filter((point) => point.key >= series[0]!.period_end && point.key <= filer.latest.period_end);
  const line = (name: string, slug: string): Series => ({
    name, points: withinHistory.map(({ key, label, filing }) => ({ key, label, value: filing ? at(filing, slug) : null })),
  });
  const latest = filer.latest;
  const revenue = at(latest, "total-revenue"), expenses = at(latest, "total-expenses"), benefits = at(latest, "total-community-benefits");
  const prior = series.at(-2);
  const since = prior ? ended(prior.period_end) : "";
  const span = `${allYears[0]} to ${allYears.at(-1)}`;
  const path = (read: (filing: Filing) => number | null) => timeline.map(({ filing }) => filing ? read(filing) : null);
  const net = (f: Filing) => { const assets = at(f, "total-assets"), owed = at(f, "total-liabilities"); return typeof assets === "number" && typeof owed === "number" ? assets - owed : null; };
  const margin = (f: Filing) => { const earned = at(f, "total-revenue"), spent = at(f, "total-expenses"); return typeof earned === "number" && typeof spent === "number" && earned !== 0 ? ((earned - spent) / earned) * 100 : null; };
  const points = (moved: number) => Math.abs(moved) < 0.05 ? "Level" : `${moved > 0 ? "▲ Up" : "▼ Down"} ${Math.abs(moved).toFixed(1)} points`;
  const amended = filer.returns.filter((f) => f.amended_return_marked);
  const facilities = [...new Map(filer.returns.flatMap((f): { name: string; city: string; county_fips: string }[] => f.facilities)
    .map((facility) => [facility.name, facility] as const)).values()];
  const benefitBars = rankedBars(benefitLines.flatMap(([slug, label]) => { const value = at(latest, slug); return typeof value === "number" ? [{ label, value, href: `${paths.commons}?measure=${encodeURIComponent(measure(slug))}&geo_id=${encodeURIComponent("filing-organization:" + ein)}` }] : []; }).sort((a, b) => b.value - a.value), {
    unit: "USD", name: `Community benefit net expense by Schedule H line, fiscal year ended ${ended(latest.period_end)}`,
    caption: `Schedule H Part I, net community benefit expense, fiscal year ended ${ended(latest.period_end)}. Lines can be negative when offsetting revenue exceeds cost. Subtotals and lines can overlap; see the return.`,
  });
  const filings = [...filer.returns].sort((a, b) => a.period_end === b.period_end ? (a.return_id < b.return_id ? 1 : -1) : a.period_end < b.period_end ? 1 : -1);
  const unverified = (unverifiedPaper as { ein: string; unverified_tax_periods: string[] }[]).find((p) => p.ein === ein)?.unverified_tax_periods ?? [];
  return {
    status: 200, title: `${filer.name}: Form 990 finances`,
    content: `<p class="record-kind"><a href="${paths.commons}">Data commons</a> · <a href="${paths.commons}?view=finances">Hospital finances</a></p>
      <h1>${html(filer.name)}</h1>
      <p class="lede">IRS Form 990 filing organization (${roles.find(([r]) => r === filer.role)![2]}) · EIN ${ein}${latest.county_fips ? ` · mails from ${html(countyFull(latest.county_fips))}` : ""}. ${html(scopeOf.get(ein)?.reader_text ?? "Every amount here covers the whole organization, not one hospital or county.")}${filer.outside ? ` ${outsideFlag}` : ""}</p>
      <dl class="data-coverage">
        <div><dt>Fiscal years with a return</dt><dd>${series.length}, ended ${ended(series[0]!.period_end)} to ${ended(latest.period_end)}${yearStrip(allYears, yearCells(filer), `${filer.name}: fiscal years with a return, ${allYears[0]} to ${allYears.at(-1)}`)}</dd></div>
        <div><dt>Source</dt><dd>IRS e-file returns${filer.returns.some((f) => f.source_format === "pdf") ? " and verified scans" : ""}</dd></div>
        <div><dt>Amended returns</dt><dd>${amended.length ? html(amended.map((f) => `fiscal year ended ${ended(f.period_end)}`).join("; ")) : "None marked"}</dd></div>
      </dl>
      <h2 class="viz-tiles-title">Fiscal year ended ${ended(latest.period_end)}</h2>
      ${statTiles([
        { label: "Total revenue", value: typeof revenue === "number" ? compact(revenue, "USD") : "Not reported", trend: path((f) => at(f, "total-revenue")), change: changeFrom(revenue, prior && at(prior, "total-revenue"), since), trendName: `Total revenue, ${span}` },
        { label: "Total expenses", value: typeof expenses === "number" ? compact(expenses, "USD") : "Not reported", trend: path((f) => at(f, "total-expenses")), change: changeFrom(expenses, prior && at(prior, "total-expenses"), since), trendName: `Total expenses, ${span}` },
        { label: "Margin", value: typeof revenue === "number" && typeof expenses === "number" ? percent(revenue - expenses, revenue) : "Not reported", trend: path(margin), change: prior && typeof margin(prior) === "number" && typeof margin(latest) === "number" ? `${points(margin(latest)! - margin(prior)!)} from ${since}` : undefined, note: "Revenue less expenses, as a share of revenue", trendName: `Margin, ${span}` },
        { label: "Community benefits", value: typeof benefits === "number" ? compact(benefits, "USD") : "Not reported", trend: path((f) => at(f, "total-community-benefits")), change: changeFrom(benefits, prior && at(prior, "total-community-benefits"), since), note: percent(benefits, expenses) ? `${percent(benefits, expenses)} of expenses · Schedule H net expense` : "Schedule H net expense", trendName: `Community benefits, ${span}` },
        { label: "Net assets", value: typeof net(latest) === "number" ? compact(net(latest)!, "USD") : "Not reported", trend: path(net), change: changeFrom(net(latest), prior && net(prior), since), note: "Assets less liabilities at year end", trendName: `Net assets, ${span}` },
      ])}
      <p class="muted">Each small line spans ${allYears[0]}–${allYears.at(-1)}. Changes compare with the preceding reviewed fiscal period.</p>
      <div class="viz-pair"><section class="record-section"><h2>Revenue and expenses</h2>
        ${trendChart([line("Revenue", "total-revenue"), line("Expenses", "total-expenses")], { unit: "USD", name: `${filer.name}: total revenue and total expenses by fiscal year`, caption: "Form 990 Part I, total revenue and total expenses. Each point is a fiscal year, placed at the calendar year it ended. A gap means no return is indexed for that year." })}
      </section>
      <section class="record-section"><h2>Assets and liabilities</h2>
        ${trendChart([line("Assets", "total-assets"), line("Liabilities", "total-liabilities")], { unit: "USD", name: `${filer.name}: total assets and total liabilities at fiscal year end`, caption: "Form 990 Part X, at the end of each fiscal year." })}
      </section></div>
      <section class="record-section"><h2>Community benefits</h2>
        ${trendChart([line("Total community benefits", "total-community-benefits")], { unit: "USD", name: `${filer.name}: total community benefits by fiscal year`, caption: "Schedule H Part I, total net community benefit expense." })}
        ${benefitBars ? `<h3>By line, latest fiscal year</h3>${benefitBars}` : ""}
        ${lineTable}
      </section>
      ${facilities.length ? `<section class="record-section"><h2>Reviewed facilities</h2><p class="muted">From Schedule H Part V. This is a reviewed subset of the sites the return lists; the amounts above are not split among them.</p><ul class="plain-list">${facilities.map((f) => `<li>${html(f.name)} <span class="muted">${html(f.city.toLowerCase().replace(/\b[a-z]/g, (l) => l.toUpperCase()))}, ${html(countyFull(f.county_fips))}</span></li>`).join("")}</ul></section>` : ""}
      <section class="record-section" id="filings"><h2>Returns</h2>
        <div class="table-scroll"><table class="data-table"><thead><tr><th scope="col">Fiscal period</th><th scope="col">Return</th><th scope="col">Schedule H</th><th scope="col">Mailing county</th><th scope="col" class="num">Total revenue</th><th scope="col" class="num">Total expenses</th><th scope="col" class="num">Community benefits</th><th scope="col">Source record</th></tr></thead>
        <tbody>${filings.map((f) => `<tr><th scope="row">${f.period_start} to ${f.period_end}</th><td>${sourceForm(f)}${f.amended_return_marked ? ' · <strong class="finance-amended">Amended</strong>' : ""}</td><td>${f.schedule_h_present ? "Included" : "Not included"}${f.replaced_by ? ' · <strong class="finance-amended">Replaced by a later return</strong>' : ""}${marksOf(f) ? ` · ${html(marksOf(f))}` : ""}${changeMarks(f)}</td><td>${f.county_fips ? html(countyLabel(f.county_fips)) : mailingUnverified}</td><td class="num">${money(at(f, "total-revenue"))}</td><td class="num">${money(at(f, "total-expenses"))}</td><td class="num">${money(at(f, "total-community-benefits"))}</td><td><a href="${html(filingRecord(paths.api, f))}">${html(f.return_id)}</a></td></tr>`).join("")}</tbody></table></div>
        ${unverified.length ? `<p class="muted">Paper returns are indexed for ${unverified.length} more tax periods (${html(unverified.map((p) => `${p.slice(0, 4)}-${p.slice(4)}`).join(", "))}). Their values are not verified, so none are shown.</p>` : ""}
      </section>
      <p><a href="${paths.commons}?view=measures&dataset=regional%3A${dataset}">Every Form 990 and Schedule H field</a> for this and the other filers is in the measure list. A blank amount means the return left it blank; it is not zero.</p>
      <p class="data-source">Source: Internal Revenue Service, Tax Exempt Organization Search. County is the filing organization's mailing county. All dollar amounts cover the filing organization. Values are reformatted, not changed.</p>`,
  };
}

const exportColumns = ["file_year", "dataset_id", "measure_id", "ccn", "facility", "report_record", "period_start", "period_end", "value", "value_status",
  "county_fips", "county", "county_status", "county_flag", "county_method", "county_evidence_url", "filed_county", "provider_file_county", "provider_file_decision",
  "linked_site_counties", "county_note", "cohort", "period_days", "change_2022_2024", "change_unavailable_reason", "review_note"];

/** /api/data/v1/hospital-finances: the facility comparison's rows, one per report value, with each report's county decision and flag. */
export async function hospitalFinancesApi(db: Db, all: All, params: URLSearchParams) {
  const format = params.get("format") || "json";
  if (format !== "json" && format !== "csv") throw new QueryError("Choose JSON or CSV.");
  const { metric, county, cohort, candidates, sources, sorted, providersWithValue, identity, changes } = await comparisonData(db, all, params);
  const rows = sorted.flatMap((facility) => sources.flatMap((source) => (facility.reports.get(source.measure_id) ?? []).map((row) => {
    const decided = reportCounty(identity, row);
    const [start, end] = row.period.split("/");
    const ccn = facility.geoId.replace(/^facility:/, "");
    return {
      file_year: source.id.slice(-4), dataset_id: source.id, measure_id: source.measure_id, ccn, facility: facility.name, report_record: row.other,
      period_start: start || null, period_end: end || start || null, value: row.suppressed ? null : row.value,
      value_status: row.suppressed ? "suppressed" : row.value === null ? "not_reported" : "reported",
      county_fips: row.county_fips, county: countyLabel(row.county_fips),
      county_status: decided?.status ?? "not_loaded", county_flag: decided?.status === "unresolved" ? "UNRESOLVED" : "",
      county_method: decided?.located?.method ?? null, county_evidence_url: decided?.located?.evidence_url ?? null,
      filed_county: decided?.filed?.published_value ?? null,
      provider_file_county: decided?.provider ? decided.provider.county_name || decided.provider.county_fips : null,
      provider_file_decision: decided?.provider?.decision ?? null,
      linked_site_counties: identity ? [...(identity.providers.get(ccn)?.counties ?? [])].sort().join("; ") : null,
      county_note: decided?.located?.note || null,
      cohort, period_days: periodDays(row.period), change_2022_2024: changes.get(facility.geoId)?.amount ?? null,
      change_unavailable_reason: changes.get(facility.geoId)?.reason ?? null,
      review_note: row.review?.notes.join("; ") || null,
    };
  })));
  const ccn = params.get("ccn");
  if (ccn !== null && !/^[0-9A-Z]{6}$/.test(ccn)) throw new QueryError("ccn must be a six-character CMS Certification Number.");
  if (ccn) rows.splice(0, rows.length, ...rows.filter((r) => r.ccn === ccn));
  const headers = { "access-control-allow-origin": "*", "cache-control": "no-store" };
  const notice = sources.map((s) => `${s.id}: ${s.notice || s.citation}`).join(" | ").replace(/[^\x20-\x7e]/g, "-").slice(0, 2000);
  if (format === "csv") return new Response(toCsv(rows, exportColumns), { headers: { ...headers, "content-type": "text/csv; charset=utf-8",
    "content-disposition": `attachment; filename="hospital-cost-reports-${metric}${county ? "-" + county : ""}.csv"`, "access-control-expose-headers": "x-data-notice", "x-data-notice": notice } });
  return Response.json({
    measure: metric, label: cmsMetrics.get(metric), facility_county: county || null, identity_loaded: Boolean(identity),
    cohort, candidate_providers: candidates, facilities: sorted.length, providers_with_value: providersWithValue, reports: new Set(rows.map((r) => r.dataset_id + ":" + r.report_record)).size,
    unresolved_reports: new Set(rows.filter((r) => r.county_status === "unresolved").map((r) => r.dataset_id + ":" + r.report_record)).size,
    sources: sources.map((s) => ({ dataset_id: s.id, measure_id: s.measure_id, source_url: s.source_url, citation: s.citation, notice: s.notice })),
    rows,
  }, { headers });
}

export function financeView(db: Db, all: All, params: URLSearchParams, paths: { commons: string; api: string }, reviewedCounties: { fips: string; name: string }[]): Promise<View> {
  const filer = params.get("filer");
  return filer ? profile(db, all, filer.replace(/\D/g, "").slice(0, 9), paths) : hub(db, all, paths, reviewedCounties, params);
}
