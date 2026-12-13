// Where a Commons value came from and how it was made: its release, the publisher's native row,
// the loader's transformation and limits, earlier versions and the calculations it supports.
// Reads the tables from migrations-data/0007_value_provenance.sql; the loader writes them.
import { html } from "../ingest/public-directory-ui";
import { regionalDataPath } from "../ingest/regional-data-contract";
import type { CommonsDb } from "./commons";
import { QueryError } from "./commons-query";
import { boundaryOf, geographyStatus, measureProfile, measureRules, scopeLabels, unitLabels, type MeasureProfile, type Verdict } from "./commons-validity";

const api = "/api/data/v1/provenance";
export const provenanceParams = ["measure_id", "dataset_id", "geo_id", "period", "sex", "race", "age", "other", "as_of"] as const;
/** The query parameters, as the OpenAPI document lists them. */
export const provenanceParameters: { name: (typeof provenanceParams)[number]; description: string; example?: string }[] = [
  { name: "measure_id", description: "Measure ID, as /measures returns it. Without geo_id, describes the measure: source, native row fields, transformation, limits and the calculations it supports.", example: "cdc-swc5-untb/sleep-ageadjprv" },
  { name: "dataset_id", description: "Dataset ID. Alone, returns the dataset's release history." },
  { name: "geo_id", description: "Geography ID of one value, such as county:42101. Needs period.", example: "county:42101" },
  { name: "period", description: "Period of the value, exactly as published in observations.", example: "2023" },
  { name: "sex", description: "Sex group of the value, when it has one." },
  { name: "race", description: "Race or ethnicity group of the value, when it has one." },
  { name: "age", description: "Age group of the value, when it has one." },
  { name: "other", description: "Other group of the value, when it has one." },
  { name: "as_of", description: "Date, YYYY-MM-DD. Answers with the release in force on that date and the value it published." },
];
const strata = ["sex", "race", "age", "other"] as const;

type Release = {
  id: string; seq: number; dataset_id: string; revision: string; series: string; edition: string; source_url: string;
  source_files: string; source_updated: string | null; loaded: string; coverage_start: string | null; coverage_end: string | null;
  row_count: number; mapping_sha256: string | null; status: string; superseded_by: string | null; superseded_on: string | null;
  note: string; recorded_by: string;
};
type Description = { release_id: string; release_seq: number; source_field: string; unit: string; locator: string; transformation: string; limitations: string };
type Match = { field: string; from?: string; value?: string; index?: number; when_type?: string; prefix_by_type?: Record<string, string> };
type Locator = { platform: string; source: string; match: Match[]; value_field?: string; low_field?: string; high_field?: string; moe_field?: string };
type Key = { geo_id: string; geo_type: string; geo_name: string; period: string; sex: string; race: string; age: string; other: string };

async function rows<T>(db: CommonsDb, sql: string, ...args: unknown[]) {
  return (await db.prepare(sql).bind(...args).all<T>()).results;
}
const missingTable = (error: unknown) => /no such table: (commons_releases|commons_measure_provenance|commons_value_versions)/.test(String((error as Error)?.message ?? error));

function release(r: Release) {
  return {
    id: r.id, dataset_id: r.dataset_id, revision: r.revision, series: r.series || null, edition: r.edition || null,
    status: r.status, loaded: r.loaded, source_updated: r.source_updated, coverage: r.coverage_start ? { start: r.coverage_start, end: r.coverage_end } : null,
    row_count: r.row_count, source_url: r.source_url, source_files: JSON.parse(r.source_files || "[]") as unknown[],
    mapping_sha256: r.mapping_sha256, superseded_by: r.superseded_by, superseded_on: r.superseded_on,
    recorded_by: r.recorded_by, ...(r.note ? { note: r.note } : {}),
  };
}

/** The publisher fields and values that identify one value's native row, and a query for it where the platform allows. */
export function nativeRow(locator: Locator, key?: Key) {
  if (!key) return { platform: locator.platform, source: locator.source, fields: locator.match.map((m) => m.field), value_field: locator.value_field ?? null };
  const code = key.geo_id.slice(key.geo_id.indexOf(":") + 1);
  const [start, end] = key.period.includes("/") ? key.period.split("/") : [key.period, key.period];
  const others = key.other.split(" · ");
  const pairs: { field: string; value: string; exact: boolean }[] = [];
  for (const m of locator.match) {
    if (m.when_type && m.when_type !== key.geo_type) continue;
    let value: string | undefined, exact = true;
    switch (m.from) {
      case undefined: value = m.value; break;
      case "geo_code": value = (m.prefix_by_type?.[key.geo_type] ?? "") + code; break;
      case "geo_name": value = key.geo_name; exact = false; break;
      case "period": value = key.period; exact = !/^\d{4}-\d{2}-\d{2}/.test(key.period); break;
      case "period_start": value = start; exact = false; break;
      case "period_end": value = end; exact = false; break;
      case "other": value = others[m.index ?? 0]; break;
      case "geo_type_label": value = undefined; break;
      default: value = (key as Record<string, string>)[m.from];
    }
    if (value !== undefined && value !== "") pairs.push({ field: m.field, value, exact });
  }
  const exactPairs = pairs.filter((p) => p.exact);
  let query: string | null = null;
  const sqlText = (v: string) => `'${v.replace(/'/g, "''")}'`;
  if (locator.platform === "socrata" && exactPairs.length) query = locator.source + "?" + new URLSearchParams(exactPairs.map((p) => [p.field, p.value]));
  else if (locator.platform === "arcgis" && exactPairs.length) query = locator.source + "?" + new URLSearchParams({ where: exactPairs.map((p) => `${p.field}=${sqlText(p.value)}`).join(" AND "), outFields: "*", f: "json" });
  else if (locator.platform === "carto" && exactPairs.length) query = locator.source + encodeURIComponent(" WHERE " + exactPairs.map((p) => `${p.field}=${sqlText(p.value)}`).join(" AND "));
  else if (locator.platform === "ckan" && exactPairs.length) query = locator.source + "&filters=" + encodeURIComponent(JSON.stringify(Object.fromEntries(exactPairs.map((p) => [p.field, p.value]))));
  return {
    platform: locator.platform, source: locator.source, query,
    match: pairs.map(({ field, value, exact }) => ({ field, value, ...(exact ? {} : { as_converted: true }) })),
    value_field: locator.value_field ?? null,
    ...(locator.low_field ? { low_field: locator.low_field } : {}), ...(locator.high_field ? { high_field: locator.high_field } : {}),
    ...(locator.moe_field ? { moe_field: locator.moe_field } : {}),
  };
}

function inForce(history: Release[], asOf: string | null) {
  if (!asOf) return history.find((r) => r.status === "current") ?? history.at(-1) ?? null;
  return [...history].reverse().find((r) => r.loaded <= asOf) ?? null;
}

function comparabilityOf(profile: MeasureProfile, geoType?: string) {
  const verdicts = measureRules(profile, geoType);
  const geo = geoType ? geographyStatus(geoType) : null;
  return {
    scope: profile.scope, scope_definition: scopeLabels[profile.scope] ?? null, unit_class: profile.unit_class, unit_class_label: unitLabels[profile.unit_class],
    period_kind: profile.period_kind, series: profile.series, edition: profile.edition || null,
    ...(geoType ? { geography: { type: geoType, boundary: boundaryOf(geoType), status: geo?.status ?? "unreviewed", ...(geo?.note ? { note: geo.note } : {}) } } : {}),
    operations: Object.fromEntries(Object.entries(verdicts).map(([op, v]) => [op, v.ok ? { valid: true, ...(v.note ? { note: v.note } : {}) } : { valid: false, reason: v.reason }])),
  };
}

/** GET /api/data/v1/provenance */
export async function provenance(db: CommonsDb, params: URLSearchParams, origin: string) {
  for (const name of params.keys()) if (!(provenanceParams as readonly string[]).includes(name)) throw new QueryError(`Unknown parameter ${name}. Use ${provenanceParams.join(", ")}.`);
  const measureId = params.get("measure_id"), asOf = params.get("as_of");
  if (asOf !== null && !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new QueryError("as_of must be a date, YYYY-MM-DD.");
  const measure = measureId ? (await rows<{ id: string; dataset_id: string; label: string; unit: string; source_field: string; geo_types: string }>(db,
    "SELECT id,dataset_id,label,unit,source_field,geo_types FROM measures WHERE id=?", measureId))[0] : undefined;
  const datasetId = measure?.dataset_id ?? params.get("dataset_id") ?? (measureId?.includes("/") ? "regional:" + measureId.split("/")[0] : null);
  if (!datasetId) throw new QueryError("Give measure_id, or dataset_id for a release history.");
  if (measure && params.get("dataset_id") && params.get("dataset_id") !== measure.dataset_id) throw new QueryError("The measure is not in that dataset.");
  const dataset = (await rows<Record<string, unknown>>(db, "SELECT id,title,publisher,source_url,license,citation,notice,kind,loaded,source_updated,row_count FROM datasets WHERE id=?", datasetId))[0];
  let history: Release[] = [], recorded = true;
  try {
    history = await rows<Release>(db, "SELECT * FROM commons_releases WHERE dataset_id=? ORDER BY seq", datasetId);
  } catch (error) {
    if (!missingTable(error)) throw error;
    recorded = false;
  }
  if (!dataset && !measureId && !history.length) return null;
  const current = inForce(history, null);
  const selected = inForce(history, asOf);
  const base = {
    dataset: dataset ? { ...dataset, page: origin + regionalDataPath(String(dataset.id)) } : null,
    provenance_recorded: recorded,
    as_of: asOf, release: selected ? release(selected) : null,
    releases: history.map(release),
    ...(asOf && !selected ? { note: "No release of this dataset had been loaded by that date." } : {}),
  };
  if (!measureId) return base;
  // A measure a later release dropped is still described by its provenance rows.
  let descriptions: Description[] = [];
  if (recorded) descriptions = await rows<Description>(db, "SELECT release_id,release_seq,source_field,unit,locator,transformation,limitations FROM commons_measure_provenance WHERE measure_id=? ORDER BY release_seq", measureId);
  if (!measure && !descriptions.length) return null;
  const seq = selected?.seq ?? Number.MAX_SAFE_INTEGER;
  const description = [...descriptions].reverse().find((d) => d.release_seq <= seq) ?? null;
  const unit = measure?.unit ?? description?.unit ?? "";
  const profile = measureProfile(measureId, datasetId, unit);
  const key = keyFrom(params);
  let geo: { type: string; name: string } | undefined;
  if (key.geo_id) geo = (await rows<{ type: string; name: string }>(db, "SELECT type,name FROM geographies WHERE id=?", key.geo_id))[0];
  const geoType = geo?.type ?? (key.geo_id ? key.geo_id.split(":")[0] : undefined);
  const locator = description ? JSON.parse(description.locator) as Locator : null;
  const out: Record<string, unknown> = {
    ...base,
    measure: { id: measureId, label: measure?.label ?? null, unit, source_field: measure?.source_field ?? description?.source_field ?? null, in_current_release: Boolean(measure),
      geo_types: measure ? JSON.parse(measure.geo_types) : null },
    description: description ? {
      described_in: description.release_id, transformation: description.transformation,
      limitations: JSON.parse(description.limitations), native_row: nativeRow(locator!),
    } : null,
    comparability: comparabilityOf(profile, geoType),
  };
  if (!key.geo_id) return out;
  if (key.period === null) throw new QueryError("A value needs geo_id and period (and any groups).");
  const fullKey: Key = { geo_id: key.geo_id, geo_type: geoType ?? "", geo_name: geo?.name ?? "", period: key.period, sex: key.sex, race: key.race, age: key.age, other: key.other };
  const keyArgs = [measureId, fullKey.geo_id, fullKey.period, fullKey.sex, fullKey.race, fullKey.age, fullKey.other];
  const keySql = "measure_id=? AND geo_id=? AND period=? AND sex=? AND race=? AND age=? AND other=?";
  const [now] = await rows<{ value: number | null; low: number | null; high: number | null; suppressed: number }>(db, `SELECT value,low,high,suppressed FROM observations WHERE ${keySql}`, ...keyArgs);
  const versions = recorded ? await rows<{ release_seq: number; release_id: string; value: number | null; low: number | null; high: number | null; suppressed: number; absent: number }>(db,
    `SELECT release_seq,release_id,value,low,high,suppressed,absent FROM commons_value_versions WHERE ${keySql} ORDER BY release_seq`, ...keyArgs) : [];
  // The value in force for a release is the first kept version at or after it, else the current value.
  const kept = selected ? versions.find((v) => v.release_seq >= selected.seq) : undefined;
  // A withdrawn dataset publishes nothing today; as_of before the withdrawal still reads what it showed.
  const withdrawn = selected?.status === "withdrawn" && (!asOf || (selected.superseded_on !== null && asOf >= selected.superseded_on));
  const at = withdrawn ? null : kept ? (kept.absent ? null : kept) : now ?? null;
  const shown = at ? { value: at.value, low: at.low, high: at.high, suppressed: Boolean(at.suppressed) } : null;
  out.value = {
    key: { measure_id: measureId, geo_id: fullKey.geo_id, geo_name: fullKey.geo_name || null, period: fullKey.period, sex: fullKey.sex, race: fullKey.race, age: fullKey.age, other: fullKey.other },
    ...(shown ? shown : { value: null, low: null, high: null, suppressed: false }),
    status: withdrawn ? "withdrawn" : !at ? (now === undefined && !versions.length ? "not_found" : "absent") : kept ? (selected?.status === "withdrawn" ? "withdrawn_later" : "superseded") : "current",
    release: kept ? kept.release_id : selected?.id ?? current?.id ?? null,
    native_row: locator ? nativeRow(locator, fullKey) : null,
    versions: versions.map((v) => ({ release: v.release_id, superseded_by: history.find((r) => r.seq === v.release_seq)?.superseded_by ?? null,
      ...(v.absent ? { absent: true } : { value: v.value, low: v.low, high: v.high, suppressed: Boolean(v.suppressed) }) })),
  };
  if (out.value && (out.value as { status: string }).status === "not_found") return { ...out, value: { ...(out.value as object), message: "No value with that key in any recorded release." } };
  return out;
}

function keyFrom(params: URLSearchParams) {
  return { geo_id: params.get("geo_id"), period: params.get("period"), ...Object.fromEntries(strata.map((s) => [s, params.get(s) ?? ""])) } as
    { geo_id: string | null; period: string | null; sex: string; race: string; age: string; other: string };
}

/** The link to a value's provenance, for tables, downloads and the assistant. */
export function provenanceUrl(origin: string, measureId: string, key?: Partial<Record<(typeof provenanceParams)[number], string>>) {
  const params = new URLSearchParams({ measure_id: measureId });
  for (const [name, value] of Object.entries(key ?? {})) if (value) params.set(name, value);
  return origin + api + "?" + params;
}

export type Disclosure = {
  source: { title: string; href: string; publisher?: string; release?: string | null; loaded?: string | null; updated?: string | null; notice?: string };
  calculation: string; limits?: string[]; withheld?: { what: string; reason: string }[]; trace?: string;
};

/** The compact "Source and calculation" note under a figure: hairline, closed by default. */
export function disclosure(d: Disclosure) {
  const release = [d.source.release, d.source.loaded && "loaded " + d.source.loaded, d.source.updated && "publisher update " + d.source.updated].filter(Boolean).join(" · ");
  const items = [
    `<dt>Source</dt><dd><a href="${html(d.source.href)}">${html(d.source.title)}</a>${d.source.publisher ? ", " + html(d.source.publisher) : ""}${release ? ` · ${html(release)}` : ""}</dd>`,
    `<dt>Calculation</dt><dd>${html(d.calculation)}</dd>`,
    ...(d.limits?.length ? [`<dt>Limits</dt><dd>${d.limits.map(html).join(" ")}</dd>`] : []),
    ...(d.withheld?.length ? [`<dt>Not shown</dt><dd>${d.withheld.map((w) => `${html(w.what)}: ${html(w.reason)}`).join(" ")}</dd>`] : []),
    ...(d.trace ? [`<dt>Trace</dt><dd><a href="${html(d.trace)}">Provenance (JSON)</a></dd>`] : []),
  ];
  return `<details class="figure-source"><summary>Source and calculation</summary><dl>${items.join("")}</dl></details>`;
}

/** The single-measure limits and withheld operations a disclosure lists. */
export function withheldFor(profile: MeasureProfile, geoType?: string, only: string[] = ["trend", "difference", "sum"]) {
  const verdicts = measureRules(profile, geoType) as Record<string, Verdict>;
  const names: Record<string, string> = { trend: "Change over time", difference: "Differences", sum: "Totals", ratio: "Ratios", rank: "Ranking" };
  return only.flatMap((op) => { const v = verdicts[op]; return v && !v.ok ? [{ what: names[op] ?? op, reason: v.reason }] : []; });
}

/** The latest description of how the loader read a measure, or null before migration 0007. */
export async function measureDescription(db: CommonsDb, measureId: string) {
  try {
    const [row] = await rows<{ release_id: string; transformation: string; limitations: string }>(db,
      "SELECT release_id,transformation,limitations FROM commons_measure_provenance WHERE measure_id=? ORDER BY release_seq DESC LIMIT 1", measureId);
    return row ? { release_id: row.release_id, transformation: row.transformation, limitations: JSON.parse(row.limitations) as string[] } : null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

export const asPublished = "Values as the publisher gives them; the Commons reformats them and computes nothing.";
