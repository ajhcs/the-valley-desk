import type { UnitClass } from "./commons-validity";

// Edition-specific display metadata. Match the analytic CSV (v3) rawvalue columns
// to the national workbook (v4) and its two Sources & Years sheets. Compound
// years refer to the inputs listed for the measure, never to a new time series.
// Workbook SHA-256 29775f15f4c1598fc644d79993d119eb84cc53b41e60ebc09dd8f04214c49bd2
export const rankingsDocumentation = "https://www.countyhealthrankings.org/health-data/methodology-and-sources/data-documentation";
type Ranking = { sourceYears: string; unit: string; factor: number; kind: UnitClass };
const percent = (sourceYears: string): Ranking => ({ sourceYears, unit: "%", factor: 100, kind: "proportion" });
const measure = (sourceYears: string, unit: string, kind: UnitClass, factor = 1): Ranking => ({ sourceYears, unit, factor, kind });
const violation = "0 = no violation, 1 = violation";
const rankings: Record<string, Ranking> = {
  v001: measure("2020–2022", "age-adjusted years lost before 75 per 100,000", "rate"),
  v002: percent("2022"),
  v003: percent("2022"),
  v004: measure("2021", "per 100,000 residents", "rate", 100_000),
  v005: measure("2022", "age-adjusted stays per 100,000 Medicare Part A fee-for-service enrollees aged 18+", "rate"),
  v009: percent("2022"),
  v011: percent("2022"),
  v014: measure("2017–2023", "births per 1,000 females aged 15–19", "rate"),
  v015: measure("2016–2022", "per 100,000 residents", "rate"),
  v021: percent("2021–2022"),
  v023: percent("2023"),
  v024: percent("2023 & 2019–2023"),
  v036: measure("2022", "age-adjusted mean days in the past 30", "rate"),
  v037: percent("2017–2023"),
  v039: measure("2016–2022", "per 100,000 residents", "rate"),
  v042: measure("2022", "age-adjusted mean days in the past 30", "rate"),
  v044: measure("2019–2023", "household income ratio (80th to 20th percentile)", "ratio"),
  v045: measure("2022", "new chlamydia diagnoses per 100,000", "rate"),
  v049: percent("2022"),
  v050: percent("2022"),
  v051: measure("2023", "residents", "count"),
  v052: percent("2023"),
  v053: percent("2023"),
  v054: percent("2023"),
  v055: percent("2023"),
  v056: percent("2023"),
  v057: percent("2023"),
  v058: percent("2020"),
  v059: percent("2019–2023"),
  v060: percent("2022"),
  v061: measure("2022", "diagnosed cases per 100,000 people aged 13+", "rate"),
  v062: measure("2024", "per 100,000 residents", "rate", 100_000),
  v063: measure("2023 & 2019–2023", "USD", "currency"),
  v065: percent("2022–2023"),
  v067: percent("2019–2023"),
  v069: percent("2019–2023"),
  v070: percent("2022"),
  v080: percent("2023"),
  v081: percent("2023"),
  v082: percent("2019–2023"),
  v083: percent("2019"),
  v085: percent("2022"),
  v088: measure("2022", "per 100,000 residents", "rate", 100_000),
  v122: percent("2022"),
  v124: measure("2023", violation, "ordinal"),
  v125: measure("2020", "daily mean PM2.5 (µg/m³)", "rate"),
  v126: percent("2023"),
  v127: measure("2020–2022", "age-adjusted deaths before 75 per 100,000", "rate"),
  v128: measure("2019–2022", "deaths per 100,000 people under 20", "rate"),
  v129: measure("2016–2022", "infant deaths per 1,000 live births", "rate"),
  v131: measure("2024", "per 100,000 residents", "rate", 100_000),
  v132: percent("2024, 2022 & 2020"),
  v133: measure("2019 & 2022", "index (0–10)", "index"),
  v134: percent("2018–2022"),
  v135: measure("2018–2022", "per 100,000 residents", "rate"),
  v136: percent("2017–2021"),
  v137: percent("2019–2023"),
  v138: measure("2020–2022", "per 100,000 residents", "rate"),
  v139: percent("2022"),
  v140: measure("2022", "per 10,000 residents", "rate"),
  v141: measure("2019–2023", "dissimilarity index (0–100)", "index"),
  v143: percent("2022"),
  v144: percent("2022"),
  v145: percent("2022"),
  v147: measure("2020–2022", "years", "years"),
  v148: measure("2018–2022", "per 100,000 residents", "rate"),
  v149: percent("2019–2023"),
  v151: measure("2019–2023", "median earnings ratio (women to men, full-time year-round)", "ratio"),
  v153: percent("2019–2023"),
  v154: percent("2019–2023"),
  v155: percent("2022"),
  v156: measure("2020", "vehicles per meter per day", "rate"),
  v159: measure("2019", "mean grade level in third grade", "index"),
  v160: measure("2019", "mean grade level in third grade", "index"),
  v161: measure("2018–2022", "age-adjusted deaths per 100,000", "rate"),
  v166: percent("2019–2023"),
  v167: measure("2023–2024", "index (0–1)", "index"),
  v168: percent("2019–2023"),
  v169: measure("2022", "USD per pupil above or below required funding", "currency"),
  v170: measure("2024", "USD per hour for one adult and two children", "currency"),
  v171: percent("2024 & 2023"),
  v172: measure("2010–2022", "per 1,000 children under 5", "rate"),
  v177: percent("2020 & 2016–2020"),
  v178: percent("2020"),
  v179: percent("2024 & 2020"),
  v180: percent("2022"),
  v181: measure("2022", "annual visits per service-area resident", "rate"),
  v182: measure("2019–2023", "categories meeting thresholds (0–3)", "ordinal"),
  v183: percent("2022"),
  v184: percent("2022"),
};

const rankingsPrefix = "county-health-rankings-2025/";
export function rankingMeta(id: string): Ranking | undefined {
  const code = id.slice(rankingsPrefix.length);
  return id.startsWith(rankingsPrefix) && Object.hasOwn(rankings, code) ? rankings[code] : undefined;
}

/** Only single-year snapshots can answer a question about one year. */
export function rankingsForYear(year: string) {
  return /^\d{4}$/.test(year) ? Object.keys(rankings)
    .filter(code => rankings[code]!.sourceYears === year)
    .map(code => rankingsPrefix + code) : [];
}

/** Presentation only. API rows, downloads and source fields keep their original scale. */
export function displayUnit(id: string, sourceUnit: string): { unit: string; factor: number } {
  const ranking = !sourceUnit && rankingMeta(id);
  return ranking ? { unit: ranking.unit, factor: ranking.factor } : { unit: sourceUnit, factor: 1 };
}

/** Keep long denominators beside the estimate instead of repeating them on each limit. */
export function estimateParts(id: string, sourceUnit: string) {
  const scale = displayUnit(id, sourceUnit);
  const qualifier = rankingMeta(id) && scale.unit !== violation && scale.unit.length > 10 ? scale.unit : "";
  const numeric = qualifier ? { ...scale, unit: "" } : scale;
  return { scale, qualifier, format: (value: number) => observationValue(value, numeric) };
}

// The PLACES observation period identifies the BRFSS survey year.
const placesEditions: Record<string, [string, "county" | "tract" | "place"]> = {
  "regional:cdc-swc5-untb": ["2025", "county"],
  "regional:cdc-cwsq-ngmh": ["2025", "tract"],
  "regional:cdc-eav7-hnsx": ["2025", "place"],
  "regional:cdc-fu4u-a9bh": ["2024", "county"],
  "regional:cdc-ai6z-tcin": ["2024", "tract"],
};
export const placesReleases: Record<string, string> = Object.fromEntries(
  Object.entries(placesEditions).map(([dataset, [year]]) => [dataset, year]),
);

// CDC describes the low and high fields on modeled PLACES prevalence as
// a 95% confidence interval. Never infer an interval from two numbers.
export const placesConfidence = {
  kind: "confidence_interval", level_percent: 95, method_url: "https://www.cdc.gov/places/methodology/index.html",
} as const;

const combinedPlaces = "regional:cdc-places-place-2024-2025";
export const isPlacesDataset = (id: string) => id === combinedPlaces || Object.hasOwn(placesEditions, id);

type RecordedEdition = { id: string; edition: string | null; series: string | null; recorded_by: string };
export function placesInterval(dataset: string, measure: string, unit: string, release?: RecordedEdition | null) {
  if (release?.recorded_by !== "loader" || !release.id.startsWith(dataset + "@") || !isPlacesDataset(dataset)) return;
  const prefix = dataset.slice("regional:".length) + "/";
  if (!measure.startsWith(prefix)) return;
  const field = measure.slice(prefix.length);
  // The combined place file also contains a Census population count.
  if (dataset === combinedPlaces) {
    if (release.series === "cdc-places" && release.edition === "2024 and 2025 releases" &&
        unit === "percent of adults" && /^[a-z0-9-]+-(crude|age-adjusted)$/.test(field)) return placesConfidence;
    return;
  }
  const [year, geography] = placesEditions[dataset]!;
  if (unit !== "%" || release.series !== "cdc-places-" + geography || release.edition !== `PLACES ${year} release`) return;
  if (/^[a-z0-9-]+-crdprv$/.test(field) || (geography !== "tract" && /^[a-z0-9-]+-ageadjprv$/.test(field))) return placesConfidence;
}

/** PLACES releases before the newest one. A search counts a measure and its earlier releases once. */
export const earlierPlaces = Object.keys(placesReleases).filter((id) => placesReleases[id]! < Object.values(placesReleases).reduce((a, b) => (a > b ? a : b)));

/**
 * Datasets whose figures are statistical model estimates, not counts or direct survey shares.
 * PLACES derives each county and tract figure from a state survey plus Census facts about who lives there;
 * the regional planning commission's health indicators are a copy of PLACES 2024; NCHS gives county drug
 * poisoning death rates from a model.
 */
const modeled = new Set([...Object.keys(placesReleases), "regional:dvrpc-regional-health-indicators", "regional:cdc-p56q-jrxg"]);
export const modelEstimate = (dataset: string) => modeled.has(dataset);
/** The unit as a reader sees it, with the model mark beside it where the figure is modelled. */
export const unitWithEstimate = (dataset: string, unit: string) => modelEstimate(dataset) ? [unit, "model estimate"].filter(Boolean).join(" · ") : unit;

export function observationPeriod(dataset: string, period: string, measureId = "") {
  const survey = placesReleases[dataset];
  if (survey) return (period ? period + " survey" : "Period not stated") + " · " + survey + " release";
  const value = period || rankingMeta(measureId)?.sourceYears || "Period not stated";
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

// Provider densities are stored to six decimal places per resident.
export const scaleValue = (value: number, factor: number) =>
  factor === 100_000 ? Math.round(value * 1_000_000) / 10 : value * factor;

export function observationValue(value: number, { unit, factor }: ReturnType<typeof displayUnit>) {
  const scaled = scaleValue(value, factor);
  if (unit === "USD") return dollars.format(scaled);
  if (unit === violation && (scaled === 0 || scaled === 1)) return scaled ? "Violation" : "No violation";
  if (["%", "percent", "percentage"].includes(unit.trim().toLowerCase())) {
    return (scaled && Math.abs(scaled) < 0.01 ? full : concise).format(scaled) + "%";
  }
  if (unit === "years") return concise.format(scaled) + " years";
  return (unit === "ratio" ? String(scaled) : full.format(scaled)) + (unit ? " " + unit : "");
}

// County is a lookup key in these releases. Preserve every source row and expose
// the separate identity needed to count systems or trace a surveillance series.
export const waterSites = "regional:sdwa-drinking-water-systems";
export const waterCounty = "regional:sdwa-drinking-water-county";
export const respiratoryAreas = "regional:nj-respiratory-ed-county-nssp";

export function reportingUnit(dataset: string) {
  if (dataset === waterCounty || dataset === waterSites) return {
    unit: "public-water-system", county_role: "served", county_sum_valid: false,
    identity: "PWSID", system_dataset: waterSites, unique_residents_available: false,
    note: "Systems appear in every listed county they serve. Count each PWSID once. Full system populations can overlap and cannot establish a unique resident count.",
  };
  if (dataset === respiratoryAreas) return {
    unit: "health-service-area", county_role: "lookup", county_sum_valid: false,
    identity: ["health_service_area", "period", "measure_id"],
    county_to_area: { "34005": "23", "34007": "23", "34015": "23", "34021": "126" },
    note: "Burlington, Camden and Gloucester select Health Service Area 23. Mercer selects area 126. Each area has one modeled category per measure and week. CDC supplied no usable values for the five Pennsylvania counties.",
  };
  return undefined;
}
