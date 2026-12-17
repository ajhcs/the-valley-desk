import { QueryError } from "./commons-query";
import type { CommonsDb } from "./commons";

const sourceColumns = "track,source_id,publisher,title,url,reuse_evidence_url,attribution,loaded,revision,row_count";
const recordColumns = [
  "id", "track", "source_id", "subject_id", "subject_type", "record_type", "period_start", "period_end",
  "county_fips", "status", "source_record_id", "source_url", "source_locator", "fields",
] as const;
export const reviewedRecordColumns = recordColumns;
const filters = ["id", "track", "source_id", "subject_id", "record_type", "county_fips", "status"] as const;
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const fieldLimits = { size: 200, id: 300 };
export const hospitalDisclosureTrack = "drug-pricing-340b-disclosures";

export type SourceRow = {
  track: string;
  source_id: string;
  publisher: string;
  title: string;
  url: string;
  reuse_evidence_url: string;
  attribution: string | null;
  loaded: string;
  revision: string;
  row_count: number;
};
type ListedRecord = Record<(typeof recordColumns)[number], string | null> & {
  id: string;
  track: string;
  source_id: string;
  fields: string;
};
type JoinedRecord = ListedRecord & Omit<SourceRow, "track" | "source_id">;

export function reviewedRecordsMapping() {
  return { filters: [...filters, "measure_id", "hospital_links"], measure_id: "Exact publisher measure ID within source_id.",
    hospital_links: "Set to 1 to include disclosures linked to the requested county_fips and facility subject_id.",
    size: fieldLimits.size, pagination: "Pass next_after as after.", fields: recordColumns };
}

export function missingReviewedSchema(error: unknown) {
  return error instanceof Error && /no such table: (?:main\.)?commons_(?:sources|records)\b/i.test(error.message);
}

export async function reviewSources(db: CommonsDb) {
  const { results } = await db.prepare(
    `SELECT ${sourceColumns} FROM commons_sources WHERE active=1 ORDER BY track,source_id`,
  ).all<SourceRow>();
  return { sources: results };
}

function requestedText(params: URLSearchParams, name: string) {
  const value = params.get(name);
  if (value !== null && (!value || value.length > fieldLimits.id || /[\u0000-\u001f\u007f]/.test(value))) {
    throw new QueryError(`Invalid ${name}.`);
  }
  return value;
}

export function hospitalRecordFilter(county: string | null, facility: string | null) {
  const values = [["county_fips", county, "county_fips"], ["subject_id", facility, "facility_id"]] as const;
  const selected = values.filter(([, value]) => value);
  const args = selected.map(([, value]) => value);
  const direct = selected.map(([column]) => `r.${column}=?`).join(" AND ");
  const linked = selected.map(([, , key]) => `json_extract(link.value,'$.${key}')=?`).join(" AND ");
  return {
    where: `((${direct}) OR r.id IN (
      SELECT d.id FROM commons_records d, json_each(d.fields,'$.hospital_links') link
      WHERE d.track=? AND ${linked}
    ))`,
    args: [...args, hospitalDisclosureTrack, ...args],
  };
}

function recordSelection(params: URLSearchParams) {
  const where = ["s.active=1"];
  const args: unknown[] = [];
  const hospitalLinks = requestedText(params, "hospital_links");
  if (hospitalLinks !== null && hospitalLinks !== "1") throw new QueryError("Invalid hospital_links.");
  for (const field of filters) {
    const value = requestedText(params, field);
    if (value === null) continue;
    if ((field === "track" || field === "source_id") && !slug.test(value)) throw new QueryError(`Invalid ${field}.`);
    if (field === "county_fips" && !/^\d{5}$/.test(value)) throw new QueryError("Invalid county_fips.");
    if (field === "status" && !["reported", "suppressed", "unavailable"].includes(value)) throw new QueryError("Invalid status.");
    if (hospitalLinks && (field === "county_fips" || field === "subject_id")) continue;
    where.push(`r.${field}=?`);
    args.push(value);
  }
  if (hospitalLinks && (params.has("county_fips") || params.has("subject_id"))) {
    const filter = hospitalRecordFilter(params.get("county_fips"), params.get("subject_id"));
    where.push(filter.where);
    args.push(...filter.args);
  }
  const measureId = requestedText(params, "measure_id");
  if (measureId !== null) {
    if (!params.has("source_id")) throw new QueryError("Select a source_id to filter by measure_id.");
    where.push("json_extract(r.fields, '$.measure_id')=?");
    args.push(measureId);
  }
  return { where, args };
}

/** Whole-selection facets are withheld above this read budget; pagination stays available. */
export async function recordDistribution(db: CommonsDb, params: URLSearchParams, dimension: "track" | "source_id" | "county_fips" | "record_type" | "status") {
  const { where, args } = recordSelection(params);
  const budget = 5000;
  const { results } = await db.prepare(
    `SELECT bucket,COUNT(*) AS n FROM (
      SELECT r.${dimension} AS bucket FROM commons_records r
      JOIN commons_sources s ON s.track=r.track AND s.source_id=r.source_id
      WHERE ${where.join(" AND ")} LIMIT ?
    ) GROUP BY bucket ORDER BY n DESC,bucket`,
  ).bind(...args, budget + 1).all<{ bucket: string | null; n: number }>();
  const count = results.reduce((total, row) => total + row.n, 0);
  return { buckets: count > budget ? [] : results, count: Math.min(count, budget), limited: count > budget };
}

export async function reviewedRecords(db: CommonsDb, params: URLSearchParams) {
  const rawSize = params.get("size");
  const size = rawSize === null ? 50 : Number(rawSize);
  if ((rawSize !== null && !/^\d{1,3}$/.test(rawSize)) || size < 1 || size > fieldLimits.size) {
    throw new QueryError(`Size must be between 1 and ${fieldLimits.size}.`);
  }
  const after = requestedText(params, "after");
  const { where, args } = recordSelection(params);
  // One source's records in one county have their own index. Reading in id order would draw SQLite to the
  // county's index and every record there, so the plus keeps the order out of that choice.
  const id = ["track", "source_id", "county_fips"].every((name) => params.get(name)) && !params.get("subject_id") && !params.get("hospital_links") ? "+r.id" : "r.id";
  if (after !== null) {
    where.push(id + ">?");
    args.push(after);
  }
  const columns = recordColumns.map((column) => `r.${column}`).join(",");
  const sourceDetails = "s.publisher,s.title,s.url,s.reuse_evidence_url,s.attribution,s.loaded,s.revision,s.row_count";
  const predicate = " WHERE " + where.join(" AND ");
  const { results } = await db.prepare(
    `SELECT ${columns},${sourceDetails} FROM commons_records r
     JOIN commons_sources s ON s.track=r.track AND s.source_id=r.source_id${predicate} ORDER BY ${id} LIMIT ?`,
  ).bind(...args, size + 1).all<JoinedRecord>();
  const sources = new Map<string, SourceRow>();
  const records = results.slice(0, size).map(({ publisher, title, url, reuse_evidence_url, attribution, loaded, revision, row_count, ...record }) => {
    const { track, source_id } = record;
    sources.set(`${track}:${source_id}`, { track, source_id, publisher, title, url, reuse_evidence_url, attribution, loaded, revision, row_count });
    return { ...record, fields: JSON.parse(record.fields) as Record<string, unknown> };
  });
  return { records, sources: [...sources.values()], next_after: results.length > size ? records.at(-1)?.id ?? null : null };
}
