import { rows, type ResearchDb } from "./public-directory-research";
import type { RegionalData, RegionalField, RegionalProfile } from "./regional-data-contract";

type RegionalPaper = { id: string; title: string };
export type PublicRegionalData = RegionalData & { metadata_reviewed: string; papers: RegionalPaper[]; profile?: RegionalProfile };

export async function regionalDataEnabled(db?: ResearchDb): Promise<boolean> {
  if (!db) return false;
  try {
    return (await rows<{ enabled: number }>(db, "SELECT enabled FROM regional_data_visibility WHERE id=1"))[0]?.enabled === 1;
  } catch {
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
  return new Map(found.map((row) => {
    const queries = row.queries ? JSON.parse(row.queries) as { sample?: string | null; queries?: string[]; note?: string | null; field_count?: number; csv_skip?: number } : {};
    const fields = detail && row.fields ? JSON.parse(row.fields) as RegionalField[] : undefined;
    const profile: RegionalProfile = {
      checked: row.checked,
      platform: row.platform,
      period: row.period_start && row.period_end ? { start: row.period_start, end: row.period_end } : null,
      row_count: row.row_count,
      regional_row_count: row.regional_row_count,
      field_count: queries.field_count ?? (fields ? fields.length : Number(row.fields ?? 0)),
      ...(detail ? { fields: fields ?? [], sample: queries.sample ?? null, queries: queries.queries ?? [], note: queries.note ?? null, ...(queries.csv_skip ? { csv_skip: queries.csv_skip } : {}) } : {}),
    };
    return [row.id, profile];
  }));
}

/** Call with records selected from research_visible. Operational review evidence stays private. */
export async function regionalDataRecords(db: ResearchDb, records: RegionalData[], detail = false): Promise<PublicRegionalData[]> {
  if (!records.length) return [];
  const ids = JSON.stringify(records.map(({ id }) => id));
  const [checks, links, profileById] = await Promise.all([
    rows<{ id: string; checked: string }>(db, `SELECT id,checked FROM regional_data_checks
      WHERE id IN (SELECT value FROM json_each(?)) AND checked IS NOT NULL`, ids),
    rows<RegionalPaper & { dataset_id: string }>(db, `SELECT l.dataset_id,v.id,v.title
      FROM regional_data_publications l JOIN research_visible v ON v.id=l.paper_id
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
  return records.map((record) => {
    const checked = checkedById.get(record.id);
    const profile = profileById.get(record.id);
    return {
      ...record,
      metadata_reviewed: record.checked,
      checked: checked && checked > record.checked ? checked : record.checked,
      papers: papersById.get(record.id) ?? [],
      ...(profile ? { profile } : {}),
    };
  });
}

export async function regionalDataRecord(db: ResearchDb, record: RegionalData): Promise<PublicRegionalData> {
  return (await regionalDataRecords(db, [record], true))[0]!;
}
