import { countyGeometry, countyViewBox } from "../ingest/public-directory-counties";
import { html } from "../ingest/public-directory-ui";
import type { CommonsDb } from "./commons";
import { countySeries } from "./commons-comparisons";
import { countyNames } from "./commons-query";
import { adjustment, displayUnit, rankingMeta } from "./commons-units";
import { check, measureProfile } from "./commons-validity";

const commons = "/discover/data";

/** The county datasets the explorer draws. Each gives one unstratified value per county and period. */
const sources: { dataset: string; short: string; keep?: RegExp; trim?: RegExp }[] = [
  { dataset: "regional:county-health-rankings-2025", short: "County Health Rankings 2025" },
  // The 2024 release has one survey year for all nine counties. The 2025 release splits the two states across years.
  { dataset: "regional:cdc-fu4u-a9bh", short: "CDC PLACES 2024", keep: / \(Age-adjusted prevalence\)$/, trim: / \(Age-adjusted prevalence\)$/ },
  { dataset: "regional:pa-estimated-drug-overdose-deaths", short: "Pennsylvania Department of Health" },
  { dataset: "regional:dvrpc-2050-population-employment-forecasts", short: "DVRPC 2050 forecast" },
  { dataset: "regional:cdc-p56q-jrxg", short: "NCHS", keep: /death rate/i, trim: /, per 100,000 \(range\)$/ },
];

export const explorerSubjects = [
  ["outcomes", "Health outcomes"], ["behaviors", "Behaviors"], ["care", "Care and prevention"],
  ["mental", "Mental health"], ["injury", "Injury and overdose"], ["money", "Income and work"],
  ["place", "Housing and environment"], ["school", "Education and civic life"], ["people", "Population"],
] as const;
type Subject = (typeof explorerSubjects)[number][0];

const placesTopics: Record<string, Subject> = {
  "Health Risk Behaviors": "behaviors", Prevention: "care", "Health-Related Social Needs": "money",
};
// First match wins. A measure no rule names is a health outcome.
const rules: [RegExp, Subject][] = [
  [/overdose|drug poisoning|firearm|homicide|injury|motor vehicle|alcohol-impaired/i, "injury"],
  [/mental|depress|lonel|social and emotional|social associations|suicide/i, "mental"],
  [/physician|dentist|provider|uninsured|insurance|mammogra|vaccin|preventable hospital|screening|checkup|dental visit|medicine/i, "care"],
  [/school|graduation|college|scores|voter|census participation|disconnected youth/i, "school"],
  [/income|poverty|unemploy|pay gap|child care cost|lunch|food insecurity|food stamps|jobs|business/i, "money"],
  [/housing|homeowner|air pollution|water|climate|parks|broadband|commute|driving alone|traffic|food environment|healthy foods|library|segregation|child care centers|exercise opportunities/i, "place"],
  [/smok|obes|inactiv|drinking|sleep/i, "behaviors"],
  [/^%|population|households|rural/i, "people"],
];

export function explorerSubject(label: string, topic = ""): Subject {
  const named = rules.find(([pattern]) => pattern.test(label))?.[1];
  return named === "mental" ? named : placesTopics[topic] ?? named ?? "outcomes";
}

type Row = { id: string; dataset_id: string; label: string; unit: string; topic: string };
export type ExplorerMeasure = {
  id: string; label: string; unit: string; subject: Subject; source: string;
  /** Keep the source values and unit intact, even for proportions displayed as percentages. */
  displayUnit: string; factor: number; sourceYears?: string;
  href: string;
  /** period -> county FIPS -> value */
  periods: Record<string, Record<string, number>>; money?: boolean;
  /** From the validity registry: why a trend is withheld (or null), its caveat, and whether the measure describes the counties themselves. */
  rules: { trend: string | null; trendNote: string | null; areal: boolean; counts: boolean; scope: string };
  provenance: string;
};

function validity(id: string, dataset: string, unit: string): ExplorerMeasure["rules"] {
  const profile = { ...measureProfile(id, dataset, unit), geo_type: "county" };
  const trend = check("trend", profile);
  const areal = check("association", profile, profile).ok;
  return { trend: trend.ok ? null : trend.reason, trendNote: trend.ok ? trend.note ?? null : null, areal, counts: profile.unit_class === "count", scope: profile.scope };
}

/**
 * Every explorer measure with its county values: one unstratified, reported value per county and
 * period. Three bounded reads: the sources' measure rows, their county observations through the
 * observations primary key, and the reviewed county series.
 */
export async function explorerCatalog(db: CommonsDb): Promise<ExplorerMeasure[]> {
  const ids = sources.map((source) => source.dataset);
  const marks = ids.map(() => "?").join(",");
  const [{ results }, { results: observed }, series] = await Promise.all([
    db.prepare(`SELECT id,dataset_id,label,unit,topic FROM measures WHERE dataset_id IN (${marks}) AND geo_types LIKE '%"county"%' ORDER BY label,id`).bind(...ids).all<Row>(),
    db.prepare(`SELECT o.measure_id,o.period,o.county_fips,o.value FROM measures m JOIN observations o ON o.measure_id=m.id
      WHERE m.dataset_id IN (${marks}) AND o.geo_id>='county:' AND o.geo_id<'county;'
      AND o.sex='' AND o.race='' AND o.age='' AND o.other='' AND o.suppressed=0 AND o.value IS NOT NULL`).bind(...ids).all<{ measure_id: string; period: string; county_fips: string; value: number }>(),
    countySeries(db),
  ]);
  const values = new Map<string, Record<string, Record<string, number>>>();
  for (const row of observed) {
    if (!countyNames[row.county_fips]) continue;
    if (!values.has(row.measure_id)) values.set(row.measure_id, {});
    ((values.get(row.measure_id)!)[row.period] ??= {})[row.county_fips] = row.value;
  }
  const measures: ExplorerMeasure[] = results.flatMap((row) => {
    const source = sources.find((candidate) => candidate.dataset === row.dataset_id)!;
    const periods = values.get(row.id);
    // A measure is drawn only when some period compares at least three counties.
    if ((source.keep && !source.keep.test(row.label)) || !periods || !Object.values(periods).some((by) => Object.keys(by).length >= 3)) return [];
    const name = source.trim ? row.label.replace(source.trim, "") : row.label;
    const qualifier = adjustment(row.id, row.label);
    const label = qualifier ? `${name} (${qualifier.toLowerCase()})` : name;
    const display = displayUnit(row.id, row.unit);
    return [{ id: row.id, label, unit: row.unit, displayUnit: display.unit, factor: display.factor, sourceYears: rankingMeta(row.id)?.sourceYears,
      subject: explorerSubject(label, row.topic), source: source.short,
      href: `${commons}?measure=${encodeURIComponent(row.id)}`, periods,
      rules: validity(row.id, row.dataset_id, row.unit), provenance: `/api/data/v1/provenance?measure_id=${encodeURIComponent(row.id)}` }];
  });
  for (const item of series) {
    measures.push({ id: "series:" + item.slug, label: item.label, unit: item.unit, displayUnit: item.unit, factor: 1,
      subject: "money", source: item.publisher,
      href: `${commons}?view=comparisons&compare=${encodeURIComponent(item.slug)}`, periods: item.periods, money: item.money,
      rules: validity("series:" + item.slug, "", item.unit), provenance: `/api/data/v1/records?source_id=${encodeURIComponent(item.source)}` });
  }
  return measures;
}

/** The explorer's whole data set, for /api/data/v1/explorer. */
export async function explorerData(db: CommonsDb) {
  const measures = await explorerCatalog(db);
  return { subjects: explorerSubjects.filter(([id]) => measures.some((measure) => measure.subject === id)).map(([id, name]) => ({ id, name })), measures };
}

const icons: Record<string, string> = {
  rank: '<path d="M3 4h12M3 9h8M3 14h5"/>',
  relate: '<circle cx="5" cy="13" r="1.6"/><circle cx="9" cy="8" r="1.6"/><circle cx="14" cy="4.5" r="1.6"/><circle cx="13" cy="12" r="1.6"/>',
  time: '<path d="M2 13l4-5 3 3 6-7"/>',
  profile: '<path d="M2 5h14M2 9h14M2 13h14"/><circle cx="6" cy="5" r="1.8" fill="currentColor"/><circle cx="12" cy="9" r="1.8" fill="currentColor"/><circle cx="8" cy="13" r="1.8" fill="currentColor"/>',
  grid: '<path d="M2.5 2.5h13v13h-13zM2.5 7h13M2.5 11.5h13M7 2.5v13M11.5 2.5v13"/>',
};
const chartNames: [string, string][] = [["rank", "Rank"], ["relate", "Compare"], ["time", "Trend"], ["profile", "Profile"], ["grid", "All"]];

/** Questions a reader can open and then change. Each is a plain explorer address. */
const starts: [string, Record<string, string>][] = [
  ["Where is life expectancy highest?", { a: "county-health-rankings-2025/v147", chart: "rank" }],
  ["How does life expectancy vary with disability prevalence?", { a: "county-health-rankings-2025/v147", b: "cdc-fu4u-a9bh/disability-ageadjprv", chart: "relate" }],
  ["How have overdose deaths changed in the five Pennsylvania counties?", { a: "pa-estimated-drug-overdose-deaths/any-drug-overdose-deaths", chart: "time" }],
  ["Where do health care jobs pay most?", { a: "series:health-care-pay", chart: "rank" }],
  ["How does Camden County compare?", { a: "county-health-rankings-2025/v147", chart: "profile", county: "34007" }],
  ["How many residents do planners project for 2050?", { a: "dvrpc-2050-population-employment-forecasts/population", chart: "time", period: "2050" }],
];

/**
 * The commons opens here: a shell that reads no data. Its script fetches the cached data set once.
 * `after` follows the explorer on the landing page.
 */
export function explorerView(api: string, nonce?: string, after = "") {
  const counties = Object.entries(countyNames).map(([fips, name]) => ({ fips, name, ...countyGeometry[fips]! }));
  const payload = JSON.stringify({ api, viewBox: countyViewBox, counties }).replace(/</g, "\\u003c");
  return {
    status: 200, title: "Data Commons",
    content: `<link rel="preload" as="fetch" href="${html(api)}/explorer" crossorigin="anonymous">
      <div class="cx viz" id="commons-explorer">
        <nav class="cx-starts" aria-label="Questions to start with">
          <div class="cx-question" aria-live="polite"><h1>Data Commons</h1></div>
          <details class="cx-questions"><summary><span class="cx-change">Choose a question</span></summary><ul>${starts.map(([question, choice]) => `<li><a href="${html(`${commons}?${new URLSearchParams({ view: "explore", ...choice })}`)}">${html(question)}</a></li>`).join("")}</ul></details>
          <a class="cx-other" href="#measures">Change measures</a>
        </nav>
        <div class="cx-picked" aria-live="polite"></div>
        <div class="cx-stage">
          <div class="cx-maps"></div>
          <div class="cx-panel">
            <div class="cx-charts" role="group" aria-label="Chart">${chartNames.map(([id, name]) => `<button type="button" data-chart="${id}" aria-pressed="false" title="${html(name)}"><svg viewBox="0 0 18 18" aria-hidden="true">${icons[id]}</svg><span>${html(name)}</span></button>`).join("")}</div>
            <div class="cx-chart" tabindex="-1"></div>
          </div>
          <div class="cx-pairs"></div>
        </div>
        <div class="cx-foot"></div>
        <h2 class="cx-index" id="measures" tabindex="-1">Explore other measures</h2>
        <nav class="cx-subjects" aria-label="Subjects"></nav>
        <p class="sr-only">Choose a small map to replace the first measure. Use + to add a second measure.</p>
        <div class="cx-grid"></div>
        <p class="cx-resources"><a href="${commons}?view=measures&amp;source_q=#sources">Find a source</a> · <a href="/discover/datasets?kind=regional-data">Datasets</a> · <a href="#api">API and downloads</a></p>
        <noscript><p>The explorer needs JavaScript. <a href="${commons}?view=measures">Browse the measures</a> or <a href="${commons}?view=comparisons">compare two counties</a> without it.</p></noscript>
      </div>
      <script type="application/json" id="commons-explorer-data"${nonce ? ` nonce="${html(nonce)}"` : ""}>${payload}</script>${after}`,
  };
}
