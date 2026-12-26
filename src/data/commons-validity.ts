// Which calculations a Commons value supports. The rules are reviewed data in
// scripts/regional-data/provenance/: each dataset's scope (who or what is counted), unit class and
// period kind; each geography type's boundary; and the release combinations checked against the
// publishers' files. Every view asks here before it computes a difference, ratio, sum, per-capita
// figure, rank, trend or association, and shows the one-line reason when the answer is no.
import comparability from "../../scripts/regional-data/provenance/comparability.json" with { type: "json" };
import geography from "../../scripts/regional-data/provenance/geography.json" with { type: "json" };
import releases from "../../scripts/regional-data/provenance/releases.json" with { type: "json" };
import { rankingMeta, waterCounty } from "./commons-units";

export const costReportMargin = "cms-hospital-cost-report-history/total-margin";
export const operations = ["difference", "ratio", "sum", "per-capita", "rank", "trend", "association"] as const;
export type Operation = (typeof operations)[number];
export type UnitClass = "percent" | "proportion" | "rate" | "currency" | "average-currency" | "ratio" | "rank" | "ordinal" | "index" | "years" | "count" | "unstated";
export type Verdict = { ok: true; note?: string } | { ok: false; reason: string };

/** `measures` names the measures, by the slug after the dataset, that count something else than the dataset's scope. */
type DatasetRule = { scope: string; period_kind: string; trend?: string; measures?: Record<string, string> };
type SeriesRule = { scope: string; unit_class: UnitClass; period_kind: string; note?: string };
const datasetRules = comparability.datasets as Record<string, DatasetRule>;
const seriesRules = comparability.record_series as Record<string, SeriesRule>;
const trendRules = comparability.trend_rules as Record<string, string>;
const unitRules = comparability.unit_classes.rules.map(([pattern, kind]) => [new RegExp(pattern!, "i"), kind as UnitClass] as const);
const geoTypes = geography.types as Record<string, { boundary: string; status: string; note?: string }>;
const releaseDatasets = releases.datasets as Record<string, { series: string; edition: string }>;
const releaseSeries = releases.series as Record<string, { combinations: Record<string, string> }>;
const geographyBased = new Set(["death-occurrence", "population", "households", "area", "program-activity", "county-workplace", "county-residents", "business-filings"]);

export const unitLabels = comparability.unit_classes.labels as Record<UnitClass, string>;
export const scopeLabels = comparability.scopes as Record<string, string>;

/** A measure's unit class, from its display unit (County Health Rankings proportions included). */
export function unitClass(measureId: string, unit: string): UnitClass {
  const text = (unit ?? "").trim();
  if (!text) return rankingMeta(measureId)?.kind ?? "unstated";
  return unitRules.find(([pattern]) => pattern.test(text))?.[1] ?? "unstated";
}

export type MeasureProfile = {
  measure_id: string; dataset_id: string; scope: string; unit_class: UnitClass; period_kind: string;
  series: string; edition: string; trend_rule: string | null; note: string | null;
};

/** The reviewed description of one measure (or a reviewed county series, `series:<slug>`). */
export function measureProfile(measureId: string, datasetId: string, unit: string): MeasureProfile {
  if (measureId.startsWith("series:")) {
    const rule = seriesRules[measureId.slice(7)];
    return { measure_id: measureId, dataset_id: datasetId, scope: rule?.scope ?? "unreviewed", unit_class: rule?.unit_class ?? "unstated",
      period_kind: rule?.period_kind ?? "unreviewed", series: measureId, edition: "", trend_rule: null, note: rule?.note ?? null };
  }
  const rule = datasetRules[datasetId];
  const release = releaseDatasets[datasetId];
  const annualViolations = datasetId === waterCounty && /\/sdwa-(?:violations|health-violations|systems-health-violation)$/.test(measureId);
  return {
    measure_id: measureId, dataset_id: datasetId, scope: rule?.measures?.[measureId.slice(measureId.indexOf("/") + 1)] ?? rule?.scope ?? "unreviewed", unit_class: unitClass(measureId, unit),
    period_kind: annualViolations ? "calendar-year" : rule?.period_kind ?? "unreviewed", series: release?.series ?? datasetId, edition: release?.edition ?? "",
    trend_rule: rule?.trend ?? null, note: annualViolations ? "The 2026 count covers only the part of the year in the third-quarter release." : null,
  };
}

/** The boundary a geography type is drawn on; tract and tract-2010 are different boundaries. */
export const boundaryOf = (geoType: string) => geoTypes[geoType]?.boundary ?? "unreviewed";
export const geographyStatus = (geoType: string) => geoTypes[geoType] ?? null;

export type Side = MeasureProfile & {
  geo_type?: string; period?: string | null; value?: number | null; low?: number | null; high?: number | null; suppressed?: boolean | number;
};

/** Why one value cannot enter a calculation, or null when it can. */
export function valueReason(side: Pick<Side, "value" | "low" | "high" | "suppressed">) {
  if (side.suppressed) return "The publisher suppressed this value.";
  if (typeof side.value !== "number") {
    return typeof side.low === "number" || typeof side.high === "number" ? "Published as a range, with no point value to compute with." : "No value was reported.";
  }
  return null;
}

const no = (reason: string): Verdict => ({ ok: false, reason });
const yes = (note?: string): Verdict => note ? { ok: true, note } : { ok: true };
const positional = new Set<UnitClass>(["rank", "ordinal"]);
const additive = new Set<UnitClass>(["count", "currency"]);

function seriesReason(a: Side, b: Side, key: string) {
  if (a.series !== b.series || a.dataset_id === b.dataset_id) return null;
  const combination = releaseSeries[a.series]?.combinations;
  const text = combination?.[key] ?? combination?.mix_releases ?? combination?.change_between_reports;
  return text?.startsWith("withheld: ") ? text.slice(10).replace(/^./, (c) => c.toUpperCase()) : null;
}

function sameFooting(op: Operation, a: Side, b: Side): Verdict | null {
  if (a.geo_type && b.geo_type && boundaryOf(a.geo_type) !== boundaryOf(b.geo_type)) {
    return no(a.geo_type.replace(/-2010$/, "") === b.geo_type.replace(/-2010$/, "")
      ? "2010 and 2020 Census boundaries differ, even where the codes match."
      : "The two values describe different kinds of area.");
  }
  if (a.scope !== b.scope) return no(`The values count different things: ${a.scope.replace(/-/g, " ")} and ${b.scope.replace(/-/g, " ")}.`);
  if (op !== "trend" && a.measure_id !== b.measure_id) {
    if (a.unit_class !== b.unit_class) return no(`The units differ: ${unitLabels[a.unit_class]} and ${unitLabels[b.unit_class]}.`);
    if (a.unit_class === "unstated") return no("The publisher does not state the unit, so different measures cannot be combined.");
  }
  return null;
}

/**
 * Whether `op` is valid for the given value or pair. Single-measure operations (rank, trend)
 * take one side; the rest take two. Pass value fields to have suppression and ranges checked too.
 */
export function check(op: Operation, a: Side, b?: Side): Verdict {
  for (const side of [a, b]) {
    if (side && "value" in side && op !== "trend" && op !== "association") {
      const reason = valueReason(side);
      if (reason) return no(reason);
    }
  }
  for (const side of [a, b]) {
    if (side?.scope === "public-water-system" && op !== "trend") {
      return no("Counties can share entire water systems. Count distinct PWSIDs and do not add county totals or infer unique residents.");
    }
    if (op === "sum" && side?.measure_id === "philadelphia-health-of-the-city/count-drug-overdose-deaths-by-drugs-involved") {
      return no("The total already includes the drug groups. Use the published total to count deaths.");
    }
    if (side?.scope === "health-service-area") {
      return no("County labels repeat Health Service Areas. Read the published category once per area and week.");
    }
  }
  if (a.scope === "death-occurrence" || b?.scope === "death-occurrence") {
    if (op === "per-capita") return no("Deaths are counted where people died. A resident rate needs deaths counted where people lived.");
    if (b && a.scope === b.scope && a.dataset_id !== b.dataset_id) {
      return no("These sources count deaths where they occurred but use different definitions. Keep the counts separate.");
    }
    if (op === "sum" && b && a.scope === b.scope && a.measure_id !== b.measure_id) {
      return no("Different death counts can overlap. An all-cause total already includes deaths from individual causes.");
    }
    const other = a.scope === "death-occurrence" ? b : a;
    if (other && ["population", "county-residents"].includes(other.scope) && (op !== "association" || other.unit_class === "count")) {
      return no("Deaths by place of death and counts by residence cover different groups of people.");
    }
  }
  // A dataset not yet in the registry supports only comparisons within its own measure.
  const unreviewed = a.scope === "unreviewed" || (b !== undefined && b.scope === "unreviewed");
  if (unreviewed && (op === "association" || op === "per-capita" || (b && b.measure_id !== a.measure_id))) return no("This measure's scope has not been reviewed for comparison with other measures.");
  switch (op) {
    case "rank": {
      if (b && (b.measure_id !== a.measure_id || b.period !== a.period)) return no("A ranking needs one measure and one period.");
      if (b && b.geo_type && a.geo_type && boundaryOf(a.geo_type) !== boundaryOf(b.geo_type)) return no("A ranking needs one boundary.");
      if (a.measure_id === costReportMargin) {
        return yes("A Medicare provider can cover several campuses. Compare identical fiscal periods. Exclude short, long and review-flagged reports from rankings. Check whether the result changes if you require reported other income.");
      }
      return yes(a.scope === "medicare-provider" ? "Ranks Medicare providers; a provider can cover several campuses." : undefined);
    }
    case "trend": {
      if (a.trend_rule) return no(trendRules[a.trend_rule]!);
      if (a.period_kind === "acs-5-year") return no("Overlapping 5-year survey estimates are not a time series.");
      if (a.period_kind === "release-snapshot") return no("The publisher gives one snapshot, not a series over time.");
      if (b) {
        const footing = sameFooting(op, a, b) ?? (a.measure_id !== b.measure_id ? seriesReason(a, b, "change_between_releases") : null);
        if (footing) return typeof footing === "string" ? no(footing) : footing;
      }
      const notes = [a.period_kind === "forecast-year" ? "Later years are forecasts, not counts." : "",
        a.period_kind === "acs-1-and-5-year" ? "Survey estimates with a margin of error. The Census Bureau published no one-year figures for 2020." : "", a.note ?? "",
        a.unit_class === "currency" && !a.note ? "Dollars as reported, not adjusted for inflation." : ""].filter(Boolean).join(" ");
      return yes(notes || undefined);
    }
    case "association": {
      if (!b) return no("An association needs two measures.");
      if (!geographyBased.has(a.scope) || !geographyBased.has(b.scope)) return no("Facility and organization figures are not values for the areas they sit in.");
      if (a.geo_type && b.geo_type && boundaryOf(a.geo_type) !== boundaryOf(b.geo_type)) return no("The two measures use different boundaries.");
      const notes = [a.period && b.period && a.period !== b.period ? `Periods differ: ${a.period} and ${b.period}.` : "",
        (a.unit_class === "count") !== (b.unit_class === "count") ? "Counts grow with population; a rate may show a different pattern." : ""].filter(Boolean).join(" ");
      return yes(notes || undefined);
    }
    default: break;
  }
  if (!b) return no("This calculation needs two values.");
  // County Health Rankings reports medians and per-person amounts, never dollar totals.
  if ((op === "per-capita" || op === "sum") && rankingMeta(a.measure_id)?.kind === "currency") {
    return no("This dollar amount is a median or a rate, not a total.");
  }
  if (op === "per-capita") {
    // Numerator and population differ in scope by design; they must share the area and period.
    if (!additive.has(a.unit_class)) return no("Only counts and dollar amounts can be divided by population.");
    if (!["population", "households", "program-activity"].includes(a.scope)) return no("A provider's or organization's amount is not a total for the area's residents.");
    if (b.unit_class !== "count" || !["population", "households"].includes(b.scope)) return no("The denominator must be a population count.");
    if (a.geo_type && b.geo_type && boundaryOf(a.geo_type) !== boundaryOf(b.geo_type)) return no("The amount and the population describe different areas.");
    if (a.period !== undefined && b.period !== undefined && a.period !== b.period) return no("The amount and the population cover different periods.");
    return yes(a.dataset_id.startsWith("regional:acs-") || b.dataset_id.startsWith("regional:acs-") ? "Survey estimates: the result carries both margins of error." : undefined);
  }
  const footing = sameFooting(op, a, b);
  if (footing) return footing;
  if (a.period !== undefined && b.period !== undefined && a.period !== b.period) {
    return no(a.measure_id === b.measure_id ? "The periods differ; that is a change over time, not a difference between places." : "The two values cover different periods.");
  }
  if (a.measure_id !== b.measure_id && (rankingMeta(a.measure_id) || rankingMeta(b.measure_id))) {
    return no("Use the same County Health Rankings measure for both places.");
  }
  const mixed = seriesReason(a, b, "mix_releases");
  if (mixed) return no(mixed);
  switch (op) {
    case "difference":
      if (positional.has(a.unit_class)) return no("Ranks and ratings are positions, not amounts.");
      return yes(["percent", "proportion"].includes(a.unit_class) ? "Difference in percentage points." : undefined);
    case "ratio":
      if (positional.has(a.unit_class) || a.unit_class === "index") return no("Ratios of ranks, ratings or index scores have no meaning.");
      if (a.unit_class === "unstated") return no("The publisher does not state the unit.");
      if ((a.value ?? 1) <= 0 || (b.value ?? 1) <= 0) return no("A ratio needs two positive values.");
      return yes();
    case "sum":
      if (!additive.has(a.unit_class)) return no("Only counts and dollar amounts add; percentages, rates and scores do not.");
      if (a.period_kind === "fiscal-period") return no("Fiscal years differ in length and timing, so their amounts do not add to a year.");
      return yes(a.dataset_id.startsWith("regional:acs-") ? "Survey margins of error do not add; the sum's margin is wider." : undefined);
  }
  return no("Unknown calculation.");
}

/** Every single-measure verdict, for the API and the explorer payload. Pair checks need two values. */
export function measureRules(profile: MeasureProfile, geoType?: string) {
  const side: Side = { ...profile, geo_type: geoType };
  const self = (op: Operation) => check(op, side, side);
  const verdicts: Record<string, Verdict> = {
    rank: check("rank", side), trend: check("trend", side),
    difference: self("difference"), ratio: self("ratio"), sum: self("sum"),
  };
  if (profile.scope === "death-occurrence") verdicts["per-capita"] = check("per-capita", side);
  return verdicts;
}

type Decision = { ccn: string; prior_report: string; later_report: string; tested: boolean; category: string; admitted: boolean };
const decisions = comparability.cost_report_comparisons.decisions as Decision[];
/** The reviewed decision on comparing a Medicare provider's two cost reports. None is admitted. */
export function costReportChange(ccn: string, prior?: string, later?: string): Verdict {
  const found = decisions.filter((d) => d.ccn === ccn && (!prior || d.prior_report === prior) && (!later || d.later_report === later));
  if (found.some((d) => d.admitted)) return yes();
  return no(found.length
    ? "Withheld after review: the campus allocation is unverified."
    : "Not reviewed; no report-to-report change is admitted while campus allocations are unverified.");
}
export const costReportDecisionCount = { total: decisions.length, admitted: decisions.filter((d) => d.admitted).length };

/** A period's span in months, or null for a point in time or an unparsed label. */
export function periodSpan(period: string): { start: number; months: number } | null {
  const month = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  let match = /^(\d{4})$/.exec(period);
  if (match) return { start: Number(match[1]) * 12, months: 12 };
  match = /^(\d{4})-(\d{4})$/.exec(period);
  if (match) return { start: Number(match[1]) * 12, months: (Number(match[2]) - Number(match[1]) + 1) * 12 };
  match = /^(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/.exec(period);
  if (match) return { start: month(match[1]!), months: month(match[2]!) - month(match[1]!) + 1 };
  return null;
}

/**
 * The periods that form one series: the most common span, without overlaps. Periods of another
 * span (a 5-year estimate among single years) are left out and named.
 */
export function seriesPeriods(periods: string[]): { keep: string[]; dropped: string[]; reason: string | null } {
  const spans = periods.map((p) => ({ p, span: periodSpan(p) }));
  if (!spans.length || spans.some((s) => !s.span)) return { keep: periods, dropped: [], reason: null };
  const counts = new Map<number, number>();
  for (const s of spans) counts.set(s.span!.months, (counts.get(s.span!.months) ?? 0) + 1);
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
  const keep = spans.filter((s) => Math.abs(s.span!.months - common) <= 1).sort((a, b) => a.span!.start - b.span!.start);
  const dropped = spans.filter((s) => Math.abs(s.span!.months - common) > 1).map((s) => s.p);
  for (let i = 1; i < keep.length; i++) {
    if (keep[i]!.span!.start < keep[i - 1]!.span!.start + keep[i - 1]!.span!.months) {
      return { keep: [], dropped: periods, reason: "The periods overlap, so they are not a series over time." };
    }
  }
  return { keep: keep.map((s) => s.p), dropped, reason: null };
}
