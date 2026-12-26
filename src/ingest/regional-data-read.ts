import { rows, type ResearchDb } from "./public-directory-research";
import { DirectoryQueryError } from "./public-directory-reads";
import { regionalListing, type RegionalData, type RegionalField, type RegionalProfile } from "./regional-data-contract";

type RegionalPaper = { id: string; title: string };
export type PublicRegionalData = RegionalData & { metadata_reviewed: string; papers: RegionalPaper[]; profile?: RegionalProfile };

/** Optional navigation can omit a failed check. An explicit request must distinguish an outage from a disabled collection. */
export async function regionalDataEnabled(db?: ResearchDb, required = false): Promise<boolean> {
  if (!db) {
    if (required) throw Error("Directory unavailable");
    return false;
  }
  try {
    return (await rows<{ enabled: number }>(db, "SELECT enabled FROM regional_data_visibility WHERE id=1"))[0]?.enabled === 1;
  } catch (error) {
    const absent = error instanceof DirectoryQueryError ? error.fault === "missing_table" : /no such table/i.test(String(error));
    if (required && !absent) throw error;
    return false;
  }
}

type ProfileRow = {
  id: string; checked: string | null; platform: string | null; fields: string | null; row_count: number | null;
  regional_row_count: number | null; period_start: string | null; period_end: string | null; queries: string | null;
};

/** Profiles from migration 0056. Before it is applied, listings simply have none. */
async function profiles(db: ResearchDb, ids: string, detail: boolean): Promise<Map<string, RegionalProfile>> {
  let found: ProfileRow[];
  try {
    found = await rows<ProfileRow>(db, `SELECT id,checked,platform,${detail ? "fields" : "json_array_length(fields) AS fields"},
      row_count,regional_row_count,period_start,period_end,queries FROM regional_data_profiles
      WHERE id IN (SELECT value FROM json_each(?)) AND checked IS NOT NULL`, ids);
  } catch {
    return new Map();
  }
  return new Map(found.map(row => [row.id, publicProfile(row, detail)]));
}

function publicProfile(row: ProfileRow, detail: boolean): RegionalProfile {
  const queries = row.queries ? JSON.parse(row.queries) as { sample?: string | null; queries?: string[]; note?: string | null; field_count?: number; csv_skip?: number } : {};
  const fields = detail && row.fields ? JSON.parse(row.fields) as RegionalField[] : undefined;
  return {
    checked: row.checked,
    platform: row.platform,
    period: row.period_start && row.period_end ? { start: row.period_start, end: row.period_end } : null,
    row_count: row.row_count,
    regional_row_count: row.regional_row_count,
    field_count: queries.field_count ?? (fields ? fields.length : Number(row.fields ?? 0)),
    ...(detail ? { fields: fields ?? [], sample: queries.sample ?? null, queries: queries.queries ?? [], note: queries.note ?? null, ...(queries.csv_skip ? { csv_skip: queries.csv_skip } : {}) } : {}),
  };
}

function publicRecord(record: RegionalData, checked: string | null | undefined, papers: RegionalPaper[], profile?: RegionalProfile): PublicRegionalData {
  return {
    ...record,
    metadata_reviewed: record.checked,
    checked: checked && checked > record.checked ? checked : record.checked,
    papers,
    ...(profile ? { profile } : {}),
  };
}

/** Call with records selected from research_visible. Operational review evidence stays private. */
export async function regionalDataRecords(db: ResearchDb, records: RegionalData[], detail = false): Promise<PublicRegionalData[]> {
  if (!records.length) return [];
  const ids = JSON.stringify(records.map(({ id }) => id));
  const [checks, links, profileById] = await Promise.all([
    rows<{ id: string; checked: string }>(db, `SELECT id,checked FROM regional_data_checks
      WHERE id IN (SELECT value FROM json_each(?)) AND checked IS NOT NULL`, ids),
    rows<RegionalPaper & { dataset_id: string }>(db, `SELECT l.dataset_id,v.id,v.title
      FROM regional_data_publications l CROSS JOIN research_visible v ON v.id=l.paper_id
      WHERE l.dataset_id IN (SELECT value FROM json_each(?)) AND v.kind='publication'
      AND COALESCE(json_extract(v.record,'$.retracted'),0)=0
      ORDER BY l.dataset_id,v.title COLLATE NOCASE,v.id`, ids),
    profiles(db, ids, detail),
  ]);
  const checkedById = new Map(checks.map(({ id, checked }) => [id, checked]));
  const papersById = new Map<string, RegionalPaper[]>();
  for (const { dataset_id, id, title } of links) {
    const papers = papersById.get(dataset_id) ?? [];
    papers.push({ id, title });
    papersById.set(dataset_id, papers);
  }
  return records.map(record => publicRecord(record, checkedById.get(record.id), papersById.get(record.id) ?? [], profileById.get(record.id)));
}

export async function regionalDataRecord(db: ResearchDb, record: RegionalData): Promise<PublicRegionalData> {
  return (await regionalDataRecords(db, [record], true))[0]!;
}

type DetailRow = ProfileRow & {
  enabled: number; removed: number; record: string | null; source_checked: string | null; papers: string;
};

/** One snapshot for JSON detail, including both withdrawal gates. Drive the paper
 * lookup from the dataset's links even when SQLite has no planner statistics. */
export async function regionalDataSnapshot(db: ResearchDb, id: string, publicationsEnabled: boolean) {
  const [row] = await rows<DetailRow>(db, `SELECT gate.enabled,
      EXISTS(SELECT 1 FROM regional_data_removals WHERE id=?) AS removed,
      d.record, c.checked AS source_checked,
      p.id,p.checked,p.platform,p.fields,p.row_count,p.regional_row_count,p.period_start,p.period_end,p.queries,
      (SELECT json_group_array(json_object('id',id,'title',title)) FROM (
        SELECT v.id,v.title
        FROM regional_data_publications l CROSS JOIN research_visible v ON v.id=l.paper_id
        WHERE ?=1 AND l.dataset_id=d.id AND v.kind='publication'
          AND COALESCE(json_extract(v.record,'$.retracted'),0)=0
        ORDER BY v.title COLLATE NOCASE,v.id
      )) AS papers
    FROM regional_data_visibility gate
    LEFT JOIN research_visible d ON d.id=? AND d.kind='regional-data'
    LEFT JOIN regional_data_checks c ON c.id=d.id
    LEFT JOIN regional_data_profiles p ON p.id=d.id AND p.checked IS NOT NULL
    WHERE gate.id=1`, id, publicationsEnabled ? 1 : 0, id);
  if (row?.enabled !== 1) return { status: 404, body: { error: "not_found" } };
  if (row.removed === 1) return { status: 410, body: { error: "regional_data_removed" } };
  if (row.record === null) return { status: 404, body: { error: "regional_data_not_found" } };
  const record = regionalListing(id, row.record);
  return { status: 200, body: { regional_data: publicRecord(record, row.source_checked,
    JSON.parse(row.papers), row.checked !== null ? publicProfile(row, true) : undefined) } };
}
