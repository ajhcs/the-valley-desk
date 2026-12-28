import { injuryCounty, injuryMetadata } from "./cdc-injury";
import type { CommonsDb } from "./commons";
import { countyNames, QueryError } from "./commons-query";
import { coverageStep } from "./commons-telemetry";
import { displayUnit, observationPeriod, observationValue } from "./commons-units";
import { acsEstimateScope, all, choose, commonsLink, type Choice, type Evidence, type Frame, type Row, type Selection, type Source } from "./coverage-model";
import geography from "../../scripts/regional-data/coverage/geography.json" with { type: "json" };

const acs = [
  ["health-insurance/b27010", "Health insurance"], ["poverty/b17001", "Poverty base"],
  ["disability/b18101", "Disability"], ["vehicle-access/b08201", "Vehicle access"],
  ["commute/b08301", "Commuting"], ["rent-burden/b25070", "Rent burden"],
].map(([key, label]) => ({ id: "acs-2024-" + key + "-001", label: label!, period: "2020-2024" }));
const poverty = [acs[1]!, { id: "acs-2024-poverty/b17001-002", label: "Below poverty", period: "2020-2024" }];
const diabetes = (tract: boolean) => [
  { id: (tract ? "cdc-ai6z-tcin" : "cdc-fu4u-a9bh") + "/diabetes-crdprv", label: "Adult diabetes", period: "2022" },
  { id: (tract ? "cdc-cwsq-ngmh" : "cdc-swc5-untb") + "/diabetes-crdprv", label: "Adult diabetes", period: "2023" },
];

function locations(unit: string) {
  if (unit === "county") return Object.entries(countyNames).map(([code, name]) => ({ code, name: name + " County" }));
  if (unit === "municipality") return Object.entries(geography.municipalities).map(([code, name]) => ({ code, name }));
  return geography.tracts.map(code => ({ code, name: "Census tract " + Number(code.slice(5, 9)) +
    (code.endsWith("00") ? "" : "." + code.slice(-2)) }));
}

type Input = Choice & { period: string };
type Observed = { geo_id: string; county_fips: string; measure_id: string; period: string; value: number | null; stratified: number; other?: string;
  low: number | null; high: number | null; suppressed: number; n: number };
type Point = Observed & { unit: string; dataset_id: string };
// Every loaded measure has under 5,000 observations. A far larger one lists its periods first.
const onePass = 20_000;

/** The leading primary key columns restrict this scan to the selected series and geography.
 * Only singleton groups may contribute a point. Do not pick one of several strata. */
function observed(db: CommonsDb, ids: string[], unit: string, periods?: string[], selected?: string) {
  const injury = unit === "county" && ids.some(id => id.startsWith("cdc-psx4-wq38/"));
  return all<Observed>(db, `SELECT o.geo_id,o.county_fips,o.measure_id,o.period,o.value,o.low,o.high,o.suppressed,
    (o.age<>'' OR o.race<>'' OR o.sex<>'' ${injury ? "" : "OR o.other<>''"}) AS stratified,
    ${injury ? "o.other," : ""}count(*) AS n FROM observations o
    WHERE o.measure_id IN (SELECT value FROM json_each(?)) AND o.geo_id>=? AND o.geo_id<?
    ${periods ? "AND o.period IN (SELECT value FROM json_each(?))" : ""}
    ${selected ? "AND o.geo_id=?" : ""}
    GROUP BY o.measure_id,o.geo_id,o.period`, JSON.stringify(ids), unit + ":", unit + ";",
    ...(periods ? [JSON.stringify(periods)] : []), ...(selected ? [selected] : []));
}

// These lists contain only the ids needed for totals. Details always use live observations.
async function tractCoverage(db: CommonsDb, ids: string[]) {
  try {
    const rows = await all<{ measure_id: string | null; period: string; available: string }>(db, `
      SELECT c.measure_id,c.period,c.available FROM geo_history_ready ok
      LEFT JOIN tract_coverage c ON c.measure_id IN (SELECT value FROM json_each(?))
      WHERE ok.id=1`, JSON.stringify(ids));
    if (!rows.length) return undefined;
    return rows.filter(row => row.measure_id !== null);
  } catch (error) {
    if (!/no such table: (?:main\.)?(?:geo_history_ready|tract_coverage)\b/i.test(String(error))) throw error;
    return undefined;
  }
}

async function suggestions(db: CommonsDb, s: Selection) {
  if (!s.find) return [];
  const ignored = new Set(["what", "is", "are", "the", "a", "of", "how", "many", "much", "about", "for", "in", "this", "my", "area"]);
  const terms = (s.find.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => !ignored.has(word));
  if (!terms.length || terms.length > 10) throw new QueryError("Enter up to ten words to find a measure.");
  return coverageStep(db.trace, "find", all<Choice>(db, `SELECT m.id,m.label||' · '||d.title AS label FROM measures m JOIN datasets d ON d.id=m.dataset_id
    WHERE EXISTS (SELECT 1 FROM json_each(m.geo_types) WHERE value=?)
    AND substr(d.id,10) NOT IN (SELECT source_id FROM commons_sources WHERE active=0)
    AND ${terms.map(() => "instr(lower(m.label||' '||d.title||' '||m.topic||' '||m.id),?)>0").join(" AND ")}
    ORDER BY m.label,d.title DESC,m.id LIMIT 20`, s.unit, ...terms));
}

function usable(point: Point | undefined) {
  return point?.n === 1 && point.suppressed === 0 && !point.stratified && point.value !== null && Number.isFinite(point.value);
}

function evidence(input: Input, point: Point | undefined, geo: string, sources: Source[]): Evidence {
  const source = point?.dataset_id ?? "regional:" + input.id.split("/")[0];
  const loaded = sources.some(d => d.id === source);
  const metadata = point?.n === 1 && !point.stratified ? point.other || undefined : undefined;
  const fields = { measure: input.id, geo_id: geo, period: input.period, ...(metadata && { other: metadata }) };
  const scope = source.startsWith("regional:acs-") ? acsEstimateScope(input.period) :
    /^regional:cdc-(ai6z-tcin|fu4u-a9bh|cwsq-ngmh|swc5-untb)$/.test(source) ? "CDC PLACES model estimate" :
    metadata && input.period.includes("/") ? metadata + " · Preliminary" : metadata;
  const ref = { label: input.label, period: observationPeriod(source, input.period, input.id), source, scope,
    href: loaded ? commonsLink(fields) : undefined };
  if (!point) {
    if (!loaded) return { ...ref, result: "Source unavailable", reason: "This source is absent from the current collection. We cannot check the publisher’s value." };
    if (["cdc-cwsq-ngmh/diabetes-crdprv", "cdc-swc5-untb/diabetes-crdprv"].includes(input.id) && /^(tract|county):42/.test(geo))
      return { ...ref, result: "PA survey unavailable", reason: "This CDC release lacks the Pennsylvania survey data needed for this estimate." };
    return { ...ref, result: "No observation", reason: "We have no row for this place and period. Check source coverage and collection dates." };
  }
  if (point.n !== 1) return { ...ref, result: "Multiple rows · choose a stratum" };
  if (point.suppressed !== 0) {
    // CDC publishes only a 1–9 band for masked counts. No midpoint or
    // estimate belongs in a comparison, even when the band is known.
    const band = metadata?.endsWith(" · Suppressed count") && point.low === 1 && point.high === 9
      ? { low: point.low, high: point.high, unit: point.unit, interval: "Published range 1–9 deaths" } : {};
    return { ...ref, ...band, result: "Suppressed", reason: "The publisher withheld this value. It is excluded from calculations." };
  }
  if (point.stratified) return { ...ref, result: "Subgroup only · check the source" };
  if (point.value === null || !usable(point)) {
    return point.low != null || point.high != null
      ? { ...ref, result: "Bounds only", reason: "A limit is available without a usable estimate." }
      : { ...ref, result: "Unavailable", reason: "A record exists, but it has no usable value for this comparison." };
  }
  const unit = displayUnit(input.id, point.unit === "estimate" ? "" : point.unit);
  const result = point.value === 0 && input.id !== "county-health-rankings-2025/v124" ? "Reported zero" : observationValue(point.value, unit);
  const interval = point.low != null && point.high != null ?
    (source.startsWith("regional:acs-") ? "90% interval " : "Source bounds ") +
      observationValue(point.low, unit) + " to " + observationValue(point.high, unit) : undefined;
  return { ...ref, result, value: point.value, unit: point.unit, low: point.low, high: point.high, interval };
}

export async function geographicFrame(db: CommonsDb, s: Selection, exportAll = false): Promise<Frame> {
  const questions = [
    { id: "six_acs_totals", label: "Six community totals · 2020–24" },
    { id: "poverty_positive_base", label: "Can I calculate the poverty rate? · 2020–24" },
    ...(s.unit === "municipality" ? [] : ["2023", "2022"].map(year => ({
      id: "diabetes_" + year, label: "Adult diabetes · " + year + " survey" }))),
  ];
  const custom = s.question.startsWith("measure:");
  // A failed first read still has its label. An unknown preset gets none and is refused below.
  if (db.trace && (custom || !s.question || questions.some(q => q.id === s.question)))
    db.trace.coverageQuestion = custom ? "measure" : "preset";
  const isPoverty = s.question === "poverty_positive_base";
  const isDiabetes = s.question.startsWith("diabetes_");
  let inputs: Input[] = isPoverty ? poverty : isDiabetes ? diabetes(s.unit === "tract") : acs;
  let periods: string[] = [];
  let series: Observed[] | undefined;
  const single = s.unit === "tract" && /^tract:\d{11}$/.test(s.id) && !isPoverty;
  let coverage: Awaited<ReturnType<typeof tractCoverage>>;
  if (custom) {
    const id = s.question.slice(8);
    const [measure] = await coverageStep(db.trace, "measure", all<Choice & { n: number }>(db, `SELECT m.id,m.label||' · '||d.title AS label,m.n FROM measures m
      JOIN datasets d ON d.id=m.dataset_id WHERE m.id=? AND EXISTS (SELECT 1 FROM json_each(m.geo_types) WHERE value=?)
      AND substr(d.id,10) NOT IN (SELECT source_id FROM commons_sources WHERE active=0)`, id, s.unit));
    if (!measure) throw new QueryError("Measure unavailable at this geographic level.");
    questions.push({ id: s.question, label: measure.label });
    // One read supplies both the period list and the values.
    if (single && measure.n <= onePass) coverage = await coverageStep(db.trace, "totals", tractCoverage(db, [id]));
    if (coverage) periods = coverage.map(row => row.period).sort().reverse();
    else if (measure.n <= onePass) series = await coverageStep(db.trace, "points", observed(db, [id], s.unit));
    if (!coverage) periods = series ? [...new Set(series.map(r => r.period))].sort().reverse() :
      (await coverageStep(db.trace, "periods", all<{period: string}>(db, `SELECT DISTINCT period FROM observations
      WHERE measure_id=? AND geo_id>=? AND geo_id<? ORDER BY period DESC LIMIT 501`, id, s.unit + ":", s.unit + ";"))).map(r => r.period);
    if (periods.length > 500) throw new QueryError("Use the measure catalog for this long time series.");
    if (s.period && !periods.includes(s.period)) throw new QueryError("Unknown measure period.");
    s.period = s.period || periods[0] || "";
    inputs = [{ id: measure.id, label: measure.label, period: s.period }];
  } else s.period = ""; // A browser can post the old period when switching back to a preset.
  const question = choose(questions, s.question);
  const ids = inputs.map(i => i.id);
  if (single && !custom) coverage = await coverageStep(db.trace, "totals", tractCoverage(db, ids));
  // Read each active measure with its source once, never per observation.
  const [found, metadata, choices] = await Promise.all([
    series ?? coverageStep(db.trace, "points", observed(db, ids, s.unit, inputs.map(i => i.period), coverage ? s.id : undefined)),
    coverageStep(db.trace, "sources", all<Source & { measure_id: string; measure_unit: string }>(db, `SELECT d.*,m.id AS measure_id,m.unit AS measure_unit
      FROM measures m JOIN datasets d ON d.id=m.dataset_id WHERE m.id IN (SELECT value FROM json_each(?))
      AND substr(d.id,10) NOT IN (SELECT source_id FROM commons_sources WHERE active=0) ORDER BY d.id`, JSON.stringify(ids))),
    suggestions(db, s),
  ]);
  const active = new Map<string, { unit: string; dataset_id: string }>();
  const sources: Source[] = [];
  for (const { measure_id, measure_unit, ...source } of metadata) {
    active.set(measure_id, { unit: measure_unit, dataset_id: source.id });
    // ORDER BY d.id keeps measures from a shared source together.
    if (sources.at(-1)?.id !== source.id) sources.push(source);
  }
  // The publisher can withdraw a series between validation and this read.
  // Discard its earlier title and period list along with the observations.
  if (custom && !active.has(inputs[0]!.id)) throw new QueryError("Measure unavailable at this geographic level.");
  const points = found.flatMap((o): Point[] => {
    const m = active.get(o.measure_id);
    if (!m || !inputs.some(i => i.period === o.period)) return [];
    const split = m.dataset_id === injuryCounty
      ? !injuryMetadata(o.measure_id, o.other ?? "", o.suppressed)
      : !!o.other;
    return [{ ...o, stratified: split ? 1 : o.stratified, unit: m.unit, dataset_id: m.dataset_id }];
  });
  const byKey = new Map(points.map(p => [JSON.stringify([p.geo_id, p.county_fips, p.measure_id, p.period]), p]));
  const available = coverage && new Map(inputs.map(i => {
    const group = active.has(i.id) && coverage.find(row => row.measure_id === i.id && row.period === i.period);
    return [i.id, new Set<string>(group ? JSON.parse(group.available) : [])];
  }));
  const rowFor = ({ code, name }: { code: string; name: string }, summaryOnly: boolean): Row => {
    const id = s.unit + ":" + code, county = code.slice(0, 5);
    const point = (i: Input) => byKey.get(JSON.stringify([id, county, i.id, i.period]));
    // summarize still needs every area for county totals, exact searches and gap priorities.
    // Poverty requires both counts and the ratio checks, even on a hidden row.
    if (summaryOnly || (s.id && s.id !== id && !isPoverty)) {
      const required = isDiabetes ? [inputs[s.question.endsWith("2023") ? 1 : 0]!] : inputs;
      const missing = required.filter(i => available ? !available.get(i.id)!.has(id) : !usable(point(i))).map(i => i.label);
      return { id, name, county, context: code, found: !missing.length, missing, result: "", next: "", evidence: [] };
    }
    const cells = inputs.map(i => evidence(i, point(i), id, sources));
    const required = isDiabetes ? [cells[s.question.endsWith("2023") ? 1 : 0]!] : cells;
    const missing = required.filter(e => e.value === undefined).map(e => e.label);
    let result = required.length === 1 ? required[0]!.result : (required.length - missing.length) + " of " + required.length + " totals";
    let next = missing.length ? "Find an unsuppressed estimate for the same geography, population and period." :
      "Check the population definition and uncertainty bounds before comparing estimates.";
    if (isPoverty) {
      const base = cells[0]!.value, below = cells[1]!.value;
      if (base === 0) {
        result = "Undefined · zero base";
        next = "A rate needs a positive base. Choose another area or period.";
      } else if (base !== undefined && below !== undefined) {
        if (base < 0 || below < 0 || below > base) {
          result = "Inconsistent counts";
          missing.push("Reconciled poverty counts");
          next = "Verify both counts against the same table before dividing.";
        } else {
          result = observationValue(below / base, { unit: "%", factor: 100 }) + " calculated";
          cells.push({ label: "Below poverty ÷ base", result, period: "2020–2024", value: below / base, unit: "ratio" });
          next = "Obtain the uncertainty of the ratio before testing differences.";
        }
      } else result = "Rate unavailable";
    }
    if (isDiabetes && missing.length && county.startsWith("42") && s.question === "diabetes_2023") {
      next = "Seek a comparable 2023 Pennsylvania survey or change the comparison to 2022. Do not substitute the earlier estimate.";
    }
    const found = !missing.length && !(isPoverty && cells[0]!.value === 0);
    return { id, name, county, context: code, found, result, missing, next, evidence: cells };
  };
  // Keep the full denominator and gap counts. Format evidence only for visible tracts.
  const defer = s.unit === "tract" && !s.id && !isPoverty && !exportAll;
  const rows = locations(s.unit).map(location => rowFor(location, defer));
  const details = defer ? (row: Row) => rowFor({ code: row.context, name: row.name }, false) : undefined;
  return { details, questions, question, periods, referenceOnly: s.unit === "municipality" && !points.length, suggestions: choices, rows, sources,
    description: custom ? "One unsuppressed numeric value per area for the selected period." :
      isPoverty ? "Below-poverty count divided by a positive total in ACS table B17001." :
      isDiabetes ? "A crude prevalence estimate for diagnosed diabetes among adults in the selected survey year." :
      "ACS totals for health insurance, poverty, disability, vehicle access, commuting and rent burden.",
    limitation: (s.unit === "municipality" ? (!points.length ? "No municipal observations loaded for these inputs. " : "") +
      "County subdivisions use county-specific boundaries. Census places and mailing cities can differ. " : "") +
      (isDiabetes ? "CDC PLACES uses modeled estimates. Pennsylvania lacks 2023 BRFSS estimates for this measure. Earlier surveys stay separate." :
      custom ? "Subgroup rows, bounds without a point estimate and suppressed values cannot supply a single area value." :
      "ACS five-year estimates have sampling error. A reported zero counts as evidence. A rate with a zero base is undefined.") };
}
