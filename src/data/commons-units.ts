// CHR&R's 2025 analytic CSV stores some, but not all, measures as proportions.
// These IDs match percentage columns in the 2025 national workbook (v4) to
// *_rawvalue in analytic_data2025_v3.csv, including Camden FIPS 34007 v060:
// 0.101 (0.088–0.115) → 10.1% (8.8%–11.5%). Never infer units by magnitude.
// https://www.countyhealthrankings.org/health-data/methodology-and-sources/data-documentation
const proportions = new Set([
  "v002", "v003", "v009", "v011", "v023", "v024", "v037", "v049", "v050",
  "v052", "v053", "v054", "v055", "v056", "v057", "v058", "v059", "v060",
  "v065", "v067", "v069", "v070", "v080", "v081", "v082", "v083", "v085",
  "v122", "v126", "v132", "v134", "v136", "v137", "v139", "v143", "v144",
  "v145", "v149", "v153", "v154", "v155", "v166", "v168", "v171", "v177",
  "v178", "v179", "v180", "v183", "v184",
]);

/** Presentation only. API rows, downloads and source fields keep their original scale. */
export function displayUnit(id: string, sourceUnit: string): { unit: string; factor: number } {
  const prefix = "county-health-rankings-2025/";
  if (!sourceUnit && id.startsWith(prefix)) {
    const code = id.slice(prefix.length);
    if (proportions.has(code)) return { unit: "%", factor: 100 };
    if (code === "v147") return { unit: "years", factor: 1 };
  }
  return { unit: sourceUnit, factor: 1 };
}

// The PLACES observation period identifies the BRFSS survey year.
export const placesReleases: Record<string, string> = {
  "regional:cdc-swc5-untb": "2025", "regional:cdc-cwsq-ngmh": "2025", "regional:cdc-eav7-hnsx": "2025",
  "regional:cdc-fu4u-a9bh": "2024", "regional:cdc-ai6z-tcin": "2024",
};

export function observationPeriod(dataset: string, period: string) {
  const survey = placesReleases[dataset];
  if (survey) return (period ? period + " survey" : "Period not stated") + " · " + survey + " release";
  const value = period || "Period not stated";
  if (dataset === "regional:county-health-rankings-2025") return value + " · 2025 release";
  if (period && (/^regional:cms-hospital-cost-report-\d{4}$/.test(dataset) || dataset === "regional:irs-990-hospital-filings")) {
    return "Fiscal period " + period.replace("/", " to ");
  }
  return value;
}

export function adjustment(id: string, label: string) {
  // CHR&R's definition for 2025 diabetes prevalence is age-adjusted for adults aged 18+.
  // https://www.countyhealthrankings.org/health-data/population-health-and-well-being/quality-of-life/physical-health/diabetes-prevalence
  if (id === "county-health-rankings-2025/v060") return "Age-adjusted · Adults 18+";
  return label.match(/\((Age-adjusted|Crude) prevalence\)$/i)?.[1] ?? "";
}

const concise = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const full = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 15 });
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2 });

export function observationValue(value: number, { unit, factor }: ReturnType<typeof displayUnit>) {
  const scaled = value * factor;
  if (unit === "USD") return dollars.format(scaled);
  if (["%", "percent", "percentage"].includes(unit.trim().toLowerCase())) {
    return (scaled && Math.abs(scaled) < 0.01 ? full : concise).format(scaled) + "%";
  }
  if (unit === "years") return concise.format(scaled) + " years";
  return (unit === "ratio" ? String(scaled) : full.format(scaled)) + (unit ? " " + unit : "");
}
