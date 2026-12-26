import bfsCalendar from "../../scripts/regional-data/waves/business-economy/bfs-calendar.json" with { type: "json" };
import { html } from "../ingest/public-directory-ui";
import type { CommonsDb } from "./commons";
import { missingReviewedSchema } from "./commons-records";
import { countyFull, countyNames } from "./commons-query";
import { explorerReturn } from "./commons-measure-comparison";
import { disclosure } from "./commons-provenance";
import { check, measureProfile, scopeLabels } from "./commons-validity";

const path = "/discover/data";
const jobsSource = "bls-qcew-annual";
const incomeSource = "bea-county-personal-income";
const applicationsSource = "census-bfs-county-applications";
const applicationPeriods: Record<string, { start: string; end: string }> = bfsCalendar;

type Preset = {
  slug: string;
  label: string;
  title: string;
  unit: string;
  source: string;
  field: string;
  sourceUnit: string;
  money?: boolean;
};
const presets: Preset[] = [
  { slug: "health-care-jobs", label: "Health care jobs", title: "Private health care and social assistance jobs", unit: "Annual average jobs", source: jobsSource, field: "employment_annual_average", sourceUnit: "jobs" },
  { slug: "income-per-person", label: "Income per person", title: "Personal income per capita", unit: "Current dollars per person", source: incomeSource, field: "per_capita_personal_income", sourceUnit: "Dollars", money: true },
  { slug: "business-applications", label: "Business applications", title: "Business applications", unit: "Applications", source: applicationsSource, field: "business_applications", sourceUnit: "applications" },
  { slug: "health-care-pay", label: "Health care pay", title: "Average annual pay in private health care and social assistance", unit: "Current dollars per job", source: jobsSource, field: "average_annual_pay", sourceUnit: "current USD per job", money: true },
];

type Status = "reported" | "suppressed" | "unavailable" | "missing";
type Source = { publisher: string; title: string; url: string; attribution: string | null };
type SeriesRow = Source & {
  id: string; source_id: string; source_url: string; county_fips: string;
  period_start: string; period_end: string; year: string; weeks: number | null;
  status: Exclude<Status, "missing">; fields: string;
};

export type ComparisonCounty = {
  fips: string; name: string; value: number | null; status: Status;
  sourceUrl: string | null; recordId: string | null;
  weeklyAverage?: number;
};

export type CountyComparisons = {
  presets: { slug: string; label: string; years: string[] }[];
  selected: Pick<Preset, "slug" | "label" | "title" | "unit">;
  source: Source;
  year: string;
  years: string[];
  periodLabel: string;
  counties: ComparisonCounty[];
  otherYear: string | null;
  otherPeriodLabel: string | null;
  otherCounties: ComparisonCounty[];
  href: string;
  formatValue(value: number): string;
};

const fullNumbers = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const perWeek = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const dateLabel = (date: string) => dateFormat.format(new Date(date + "T00:00:00Z"));

function comparisonUrl(slug: string, year?: string, left?: string, right?: string) {
  const params = new URLSearchParams({ view: "comparisons", compare: slug });
  if (year) params.set("year", year);
  if (left) params.set("left", left);
  if (right) params.set("right", right);
  return path + "?" + params;
}

async function seriesRows(db: CommonsDb) {
  // Select county-wide source series here. Subindustries, establishment size classes and
  // total-covered employment cannot stand in for the private NAICS 62 annual average.
  const sql = `SELECT r.id,r.source_id,r.source_url,r.county_fips,r.period_start,r.period_end,r.status,
    s.publisher,s.title,s.url,s.attribution,
    CASE WHEN r.source_id=? THEN json_extract(r.fields,'$.source_year_label') ELSE substr(r.period_start,1,4) END AS year,
    json_extract(r.fields,'$.weeks_in_period') AS weeks,
    json_object('employment_annual_average',json_extract(r.fields,'$.employment_annual_average'),
      'average_annual_pay',json_extract(r.fields,'$.average_annual_pay'),
      'per_capita_personal_income',json_extract(r.fields,'$.per_capita_personal_income'),
      'business_applications',json_extract(r.fields,'$.business_applications')) AS fields
    FROM commons_sources s JOIN commons_records r ON r.track=s.track AND r.source_id=s.source_id
    WHERE s.active=1 AND s.track='business-economy' AND s.source_id IN (?,?,?)
      AND r.subject_type='county' AND r.subject_id='county:'||r.county_fips
      AND r.county_fips IN (${Object.keys(countyNames).map(() => "?").join(",")})
      AND (
        (r.source_id=? AND r.record_type='employment_and_wages'
          AND json_extract(r.fields,'$.industry_code')='62' AND json_extract(r.fields,'$.ownership_code')='5'
          AND json_extract(r.fields,'$.aggregation_level_code')='74'
          AND r.source_record_id=r.county_fips||'/'||substr(r.period_start,1,4)||'/5/62/0')
        OR (r.source_id=? AND r.record_type='county_personal_income' AND json_extract(r.fields,'$.table')='CAINC1')
        OR (r.source_id=? AND r.record_type='business_applications')
      )`;
  try {
    return (await db.prepare(sql).bind(applicationsSource, jobsSource, incomeSource, applicationsSource,
      ...Object.keys(countyNames), jobsSource, incomeSource, applicationsSource).all<SeriesRow>()).results;
  } catch (error) {
    // The earlier observation database can serve the Commons before reviewed records are installed.
    if (missingReviewedSchema(error)) return [];
    throw error;
  }
}

function validPeriod(row: SeriesRow) {
  if (!/^\d{4}$/.test(row.year)) return false;
  if (row.source_id !== applicationsSource) {
    return row.period_start === row.year + "-01-01" && row.period_end === row.year + "-12-31";
  }
  const start = Date.parse(row.period_start + "T00:00:00Z"), end = Date.parse(row.period_end + "T00:00:00Z");
  return (row.weeks === 52 || row.weeks === 53) && (end - start) / 86400000 + 1 === row.weeks * 7
    && start <= Date.UTC(Number(row.year), 6) && end >= Date.UTC(Number(row.year), 6);
}

function countyValues(rows: SeriesRow[], preset: Preset): ComparisonCounty[] {
  // Ambiguous values stay out of the ranking, even if the two source rows agree.
  return Object.entries(countyNames).map(([fips, name]): ComparisonCounty => {
    const matches = rows.filter((r) => r.county_fips === fips);
    const county = { fips, name, value: null, sourceUrl: null, recordId: null };
    if (matches.length !== 1) return { ...county, status: matches.length ? "unavailable" : "missing" };
    const r = matches[0]!;
    const metric = JSON.parse(r.fields)[preset.field] as {
      value?: number | null; unit?: string; status?: string; dollar_basis?: string;
    } | null;
    const usable = r.status === "reported" && metric?.status === "reported" && metric.unit === preset.sourceUnit
      && (!preset.money || metric.dollar_basis === "current") && typeof metric.value === "number" && Number.isFinite(metric.value);
    const value = usable ? metric!.value! : null;
    const status = value !== null ? "reported" : r.status === "suppressed" || metric?.status === "suppressed" ? "suppressed" : "unavailable";
    // The calendar guard above checks the span in days. Some Census observations cover two weeks.
    const rate = preset.source === applicationsSource && value !== null && r.weeks
      ? { weeklyAverage: value / r.weeks } : {};
    return { ...county, value, status, sourceUrl: r.source_url, recordId: r.id, ...rate };
  }).sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.name.localeCompare(b.name));
}

function periodLabel(row: SeriesRow) {
  return row.source_id === applicationsSource
    ? `${dateLabel(row.period_start)} – ${dateLabel(row.period_end)} · ${row.weeks} weeks`
    : row.year;
}

function comparablePeriods(rows: SeriesRow[]) {
  const groups = new Map<string, Map<string, SeriesRow[]>>();
  for (const row of rows) {
    if (!validPeriod(row)) continue;
    if (!groups.has(row.source_id)) groups.set(row.source_id, new Map());
    const byYear = groups.get(row.source_id)!;
    if (!byYear.has(row.year)) byYear.set(row.year, []);
    byYear.get(row.year)!.push(row);
  }
  // A publisher year is comparable only if every included county has the same period.
  for (const byYear of groups.values()) {
    for (const [year, group] of byYear) {
      const first = group[0]!;
      const period = first.source_id === applicationsSource ? applicationPeriods[year]
        : { start: first.period_start, end: first.period_end };
      if (!period || group.some(row => row.period_start !== period.start || row.period_end !== period.end)) byYear.delete(year);
    }
  }
  return groups;
}

export async function loadCountyComparisons(db: CommonsDb, slug?: string | null, year?: string | null): Promise<CountyComparisons | null> {
  const groups = comparablePeriods(await seriesRows(db));
  const available = presets.filter((preset) => groups.get(preset.source)?.size);
  const preset = slug ? available.find((p) => p.slug === slug) : available[0];
  if (!preset) return null;
  const byYear = groups.get(preset.source)!;
  const years = [...byYear.keys()].sort().reverse();
  const selectedYear = year ?? years[0]!;
  const current = byYear.get(selectedYear);
  if (!current) return null;
  const otherYear = years.find((y) => y < selectedYear) ?? years[years.indexOf(selectedYear) - 1];
  const other = otherYear && otherYear !== selectedYear ? byYear.get(otherYear) : undefined;
  const { publisher, title, url, attribution } = current[0]!;
  return {
    presets: available.map(({ slug, label, source }) => ({ slug, label, years: [...groups.get(source)!.keys()].sort().reverse() })), selected: preset,
    source: { publisher, title, url, attribution }, year: selectedYear, years, counties: countyValues(current, preset),
    periodLabel: periodLabel(current[0]!), otherCounties: other ? countyValues(other, preset) : [],
    otherYear: other?.[0]?.year ?? null, otherPeriodLabel: other ? periodLabel(other[0]!) : null,
    href: comparisonUrl(preset.slug, selectedYear), formatValue: (value) => preset.money ? dollars.format(value) : fullNumbers.format(value),
  };
}

/** Every reviewed county series, by preset and publisher year, for the explorer. Only reported values are kept. */
export async function countySeries(db: CommonsDb) {
  const groups = comparablePeriods(await seriesRows(db));
  return presets.flatMap((preset) => {
    const byYear = groups.get(preset.source);
    if (!byYear?.size) return [];
    const periods: Record<string, Record<string, number>> = {};
    for (const [year, rows] of byYear) {
      const values = countyValues(rows, preset).filter((county) => county.value !== null);
      if (values.length >= 3) periods[year] = Object.fromEntries(values.map((county) => [county.fips, county.value!]));
    }
    if (!Object.keys(periods).length) return [];
    return [{ slug: preset.slug, label: preset.title, unit: preset.unit, money: Boolean(preset.money), publisher: byYear.values().next().value![0]!.publisher, source: preset.source, periods }];
  });
}

const missingReason: Record<Status, string> = {
  reported: "", suppressed: "the publisher suppressed this value.", unavailable: "no single reported value for this period.", missing: "no record for this period.",
};
const statusLabels: Record<Status, string> = { reported: "Reported", suppressed: "Suppressed", unavailable: "Unavailable", missing: "No record" };

function valueLink(row: ComparisonCounty, format: CountyComparisons["formatValue"]) {
  const label = row.value === null ? statusLabels[row.status] : format(row.value);
  if (!row.recordId) return label;
  return `<a href="${path}?view=records&amp;id=${encodeURIComponent(row.recordId)}" aria-label="${html(countyFull(row.fips) + ": " + label + ", source record")}">${html(label)}</a>`;
}

function rankedValue(row: ComparisonCounty, format: CountyComparisons["formatValue"]) {
  const total = valueLink(row, format);
  return row.weeklyAverage === undefined ? total
    : total + `<br><small class="muted">${perWeek.format(row.weeklyAverage)}<span class="sr-only"> per week</span></small>`;
}

function countySelect(name: "left" | "right", label: string, selected: string) {
  const options = Object.entries(countyNames).sort((a, b) => a[1].localeCompare(b[1]));
  return `<label>${label}<select name="${name}">${options.map(([value]) => `<option value="${value}"${value === selected ? " selected" : ""}>${html(countyFull(value))}</option>`).join("")}</select></label>`;
}

export async function comparisonView(db: CommonsDb, url: URL) {
  const params = url.searchParams, slug = params.get("compare"), year = params.get("year");
  const comparison = await loadCountyComparisons(db, slug, year);
  const heading = "Compare two counties";
  if (!comparison) return {
    status: slug || year ? 404 : 200, title: heading,
    content: `<h1>${heading}</h1><p>No reviewed county comparison is available${slug || year ? " for that selection" : ""}.</p><p><a href="${path}${slug || year ? "?view=comparisons" : "?view=measures"}">${slug || year ? "Browse available comparisons" : "Explore regional measures"}</a></p>`,
  };
  const { counties, selected, source, years, formatValue } = comparison;
  const first = params.get("left") ?? counties[0]!.fips;
  const second = params.get("right") ?? counties.find((county) => county.fips !== first)!.fips;
  const left = counties.find((county) => county.fips === first);
  const right = counties.find((county) => county.fips === second);
  if (!left || !right) return { status: 400, title: heading, content: `<h1>${heading}</h1><p>Choose two counties in the nine-county region.</p><p><a href="${html(comparison.href)}">Choose counties</a></p>` };
  const otherByCounty = new Map(comparison.otherCounties.map((c) => [c.fips, c]));
  const reported = counties.filter((c) => c.value !== null).length;
  const explore = new URLSearchParams({ view: "explore", county: first, right: second, chart: "rank", subject: "money" });
  if (reported >= 3) {
    explore.set("a", "series:" + selected.slug);
    explore.set("period", comparison.year);
  }
  const peak = Math.max(1, ...counties.map((c) => c.value ?? 0));
  const focusTile = (c: ComparisonCounty) => `<div><dt>${html(countyFull(c.fips))}</dt><dd>${valueLink(c, formatValue)}</dd></div>`;
  // The registry decides whether a difference is meaningful; a missing or suppressed value says why it is absent.
  const profile = measureProfile("series:" + selected.slug, "", selected.unit);
  const pair = check("difference", { ...profile, geo_type: "county", period: comparison.year, value: left.value, suppressed: left.status === "suppressed" },
    { ...profile, geo_type: "county", period: comparison.year, value: right.value, suppressed: right.status === "suppressed" });
  const gapReason = first === second ? "Choose a different second county to see the difference."
    : left.value === null ? `${countyFull(left.fips)}: ${missingReason[left.status]}` : right.value === null ? `${countyFull(right.fips)}: ${missingReason[right.status]}`
    : pair.ok ? null : pair.reason;
  const gap = gapReason === null ? left.value! - right.value! : null;
  const gapLabel = gap === null ? "—" : (gap > 0 ? "+" : "") + formatValue(gap);
  const applications = selected.slug === "business-applications";
  const weeksNote = applications && (comparison.year === "2020" || comparison.otherYear === "2020")
    ? ' <a href="https://www.census.gov/econ/bfs/pdf/previous_announcements.pdf#page=6">Census combined the last two weeks of 2020</a> in one report. The average uses all 53 weeks.' : "";
  const figureSource = disclosure({
    source: { title: source.title, href: source.url, publisher: source.publisher, release: comparison.periodLabel, notice: source.attribution || undefined },
    calculation: `${applications ? "The Census Bureau adds statistical noise to county totals. We divide each total by the weeks in that reporting year." : "Each value is the publisher's, from one reviewed record per county."} The difference is ${countyFull(left.fips)} minus ${countyFull(right.fips)} for the same ${applications ? "reporting weeks, using the annual totals" : "year"}.`,
    limits: [scopeLabels[profile.scope] ?? "", profile.note ?? ""].filter(Boolean),
    trace: "/api/data/v1/records?source_id=" + encodeURIComponent(selected.slug === "income-per-person" ? incomeSource : selected.slug === "business-applications" ? applicationsSource : jobsSource),
  });
  const subheading = applications ? ` · ${html(comparison.periodLabel)}` : "";
  // Each number opens the underlying reviewed record, with publisher evidence and a source locator.
  return { status: 200, title: heading, content: `<div class="comparison-page">${explorerReturn(params)}<h1>${heading}</h1>
    <nav class="comparison-menu" aria-label="Comparison presets">${comparison.presets.map((p) => `<a href="${html(comparisonUrl(p.slug, p.years.includes(comparison.year) ? comparison.year : undefined, first, second))}"${p.slug === selected.slug ? ' aria-current="page"' : ""}>${html(p.label)}</a>`).join("")}</nav>
    <h2>${html(selected.title)}</h2><p class="comparison-meta">${html(selected.unit)} · ${html(comparison.year)}${subheading} · ${reported} of ${counties.length} counties reporting</p>
    <form class="comparison-controls" method="get" action="${path}"><input type="hidden" name="view" value="comparisons"><input type="hidden" name="compare" value="${selected.slug}">
    ${params.has("from_explorer") ? `<input type="hidden" name="from_explorer" value="${html(params.get("from_explorer")!)}">` : ""}
    ${countySelect("left", "First county", first)}${countySelect("right", "Second county", second)}
    <label>Year<select name="year">${years.map((y) => `<option${y === comparison.year ? " selected" : ""}>${y}</option>`).join("")}</select></label><button type="submit">Compare</button></form>
    <dl class="comparison-focus">${focusTile(left)}${focusTile(right)}<div><dt>${first === second ? "Difference" : `<span class="difference-short" aria-hidden="true">Difference</span><span class="difference-long">${html(countyFull(left.fips) + " minus " + countyFull(right.fips))}</span>`}</dt><dd>${gapLabel}</dd></div></dl>
    ${gapReason ? `<p class="comparison-meta" role="note">${first === second ? "" : "Difference not shown. "}${html(gapReason)}</p>` : ""}
    <div class="commons-section-head"><h2>County ranking</h2>
      <a href="${path}?${html(explore.toString())}">Explore all nine counties</a></div>
    ${reported < 3 ? '<p class="comparison-meta">This measure needs at least three counties reporting for a map.</p>' : ""}
    <table class="data-table comparison-ranking"><caption${applications ? "" : ' class="sr-only"'}>${applications
      ? `Annual total above, average applications per week below. Bars show ${comparison.year} totals.${weeksNote}`
      : `${html(selected.unit)} · Ranked by ${comparison.year}`}</caption>
    <thead><tr><th scope="col">County</th><th scope="col"><span class="sr-only">Relative value</span></th><th scope="col" class="num">${comparison.year}</th>${comparison.otherYear ? `<th scope="col" class="num">${comparison.otherYear}</th>` : ""}</tr></thead>
    <tbody>${counties.map((c) => {
      const other = otherByCounty.get(c.fips);
      return `<tr${c.fips === first || c.fips === second ? ' class="comparison-picked"' : ""}><th scope="row">${html(countyFull(c.fips))}</th><td class="comparison-bar">${c.value !== null ? `<svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="comparison-track" width="100" height="8" rx="2"/><rect class="comparison-fill" width="${100 * c.value / peak}" height="8" rx="2"/></svg>` : ""}</td><td class="num">${rankedValue(c, formatValue)}</td>${other ? `<td class="num">${rankedValue(other, formatValue)}</td>` : ""}</tr>`;
    }).join("")}</tbody></table>
    ${applications && comparison.otherPeriodLabel ? `<p class="comparison-meta">${comparison.otherYear} reporting period · ${html(comparison.otherPeriodLabel)}</p>` : ""}
    ${figureSource}
    </div>` };
}
