import snapshot from "./drug-county-review.json" with { type: "json" };
import { minimumPublishers } from "./drug-price-minimum";

export const negotiatedExclusions = "Negotiated medians exclude self-pay lines (including charity and unadjusted charges), Medicare supplements (Medigap) and military, VA and other federal programs (including TRICARE).";

type Row = Record<string, unknown>;
type Pair = (string | null | number)[];
type Filing = {
  file: string; publisher: string; price_list: string; county_fips: string; counties: string[] | null;
  in_region: boolean; ccn: string | null; updated: string | null; source_sha256: string; outside_county?: string | null;
};
type Audit = {
  files: Filing[];
  eligible: Record<string, number[]>;
  scenarios: Record<string, Record<string, { grouped?: Pair; filed?: Pair | null }>>;
  review?: { files: string[]; date: string; matched_rows: number; status: string; source: string };
};

export function countyAudit(raw: unknown, revision: unknown): Audit | undefined {
  if (raw) return raw as Audit;
  if (revision === snapshot.revision) return snapshot.audit;
}

export function filingContext(row: Row, revision: unknown) {
  const file = countyAudit(undefined, revision)?.files.find(f => f.file === row.file);
  return file ? { ...file, ...row } : row;
}

export function countyComparison(page: Row, county: string) {
  const audit = page.county_audit as Audit | undefined;
  const selected = (page.by_county as Record<string, { negotiated: Record<string, { median: string | null; publishers: number }> }>)[county];
  const result = (pair: Pair | null) => {
    const n = typeof pair?.[1] === "number" && Number.isSafeInteger(pair[1]) && pair[1] >= 0 ? pair[1] : null;
    const median = n !== null && n >= minimumPublishers && pair?.[0] != null ? String(pair[0]) : null;
    return { median, n, reason: n === null ? "scope_unknown" : !n ? "no_eligible_line" :
      n < minimumPublishers ? "below_minimum" : median === null ? "unavailable" : null };
  };
  const membership = (f: Filing) => f.in_region === false ? "outside_region" :
    f.counties?.includes(county) ? "filing" : f.county_fips === county ? f.counties?.length ? "provider_home_only" : "home_scope_unknown" : "other_county";
  const files = audit?.files.map(f => {
    const review = audit.review?.files.includes(f.file) ? audit.review : undefined;
    return { ...f, membership: membership(f), publisher_key: f.publisher, publisher_key_date: f.updated,
      identity_review: review?.status ?? "name only", review_date: review?.date ?? null,
      source: "/discover/data?view=prices&file=" + f.file };
  });
  const comparisons = (page.drugs as Row[]).map(drug => {
    const code = String(drug.code);
    const saved = selected.negotiated[code];
    const base: Pair = saved ? [saved.median, saved.publishers] : [null, 0];
    const alternate = audit?.scenarios[county]?.[code];
    const names = result(base);
    const grouped = result(audit?.review ? alternate?.grouped ?? base : null);
    const filed = result(!audit || alternate?.filed === null ? null : alternate?.filed ?? base);
    const eligible = files && (audit?.eligible[code] ?? []).map(i => files[i]!)
      .filter(f => f.membership !== "outside_region" && f.membership !== "other_county");
    return {
      county, code, brand: drug.brand, publisher_names: names.n, median: names.median, reason: names.reason,
      grouped_publishers: grouped.n, grouped_median: grouped.median, grouped_reason: grouped.reason,
      filing_publishers: filed.n, filing_median: filed.median, filing_reason: filed.reason,
      eligible_files: eligible?.map(f => f.file), distinct_lists: eligible && new Set(eligible.map(f => f.price_list)).size,
      provider_home_only: eligible?.filter(f => f.membership === "provider_home_only").map(f => f.file),
      review_date: alternate?.grouped ? audit?.review?.date : null,
    };
  });
  return { county, comparisons, files, review: audit?.review,
    method: `Each publisher name contributes the median of its eligible negotiated line ratios. The county median requires at least three names. Grouped combines only the reviewed pair. Filing excludes provider-home-only links. Ratios use the Medicare Part B limit per billing unit for the quarter of the reported update, or the quarter containing December 15, 2026 for undated filings. ${negotiatedExclusions} The pooled median includes negotiated rates with no stated plan type. In the ratio file, keep rows with kind = negotiated and plan_group other than self_pay_supplemental.` };
}
