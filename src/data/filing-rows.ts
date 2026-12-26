import type { CommonsDb } from "./commons";

export type FileRow = { id: string; source_id: string; status: string; fields: string; publisher: string };

// This index is only a locator. Each request still reads the current source,
// current record and file digest. Older IDs and new filings use the directory.
export type IndexedFileRow = FileRow & { file_id?: string; sha256: string; has_drugs?: number };

export async function indexedFileRows(db: CommonsDb, ids: readonly string[], html: boolean, report?: (rows: number) => void,
  hospitalRelease?: { generation: number; revision: string }): Promise<Map<string, IndexedFileRow>> {
  const requested = new Set(ids.filter(id => /^[a-f0-9]{16}$/.test(id)));
  const files = new Map<string, IndexedFileRow>();
  if (!requested.size) return files;
  const single = requested.size === 1;
  const id = requested.values().next().value!;
  const drugLink = html ? `, EXISTS (SELECT 1 FROM code_meaning_release m CROSS JOIN drug_price_files d
        WHERE m.id=1 AND d.generation=m.generation AND d.file=f.id) AS has_drugs` : "";
  // Only a match by hospital name relies on the unified crosswalk. Drop
  // those links if the serving generation changed between the two reads.
  const sameRelease = hospitalRelease
    ? " AND EXISTS (SELECT 1 FROM commons_unified_release WHERE id=1 AND generation=? AND revision=?)" : "";
  const args = hospitalRelease ? [hospitalRelease.generation, hospitalRelease.revision] : [];
  let rows: IndexedFileRow[];
  try {
    const result = await db.prepare(`SELECT r.id,r.source_id,r.status,r.fields,s.publisher,f.sha256${single ? "" : ",f.id AS file_id"} ${drugLink}
      FROM code_price_link_release l
      CROSS JOIN code_price_link_builds b ON b.generation=l.generation AND b.revision=l.revision AND b.sealed=1
      ${single ? "" : "CROSS JOIN json_each(?) j"}
      CROSS JOIN code_price_files f ON f.generation=l.generation AND f.id=${single ? "?" : "j.value"}
      CROSS JOIN commons_records r ON r.id=f.record_id AND r.source_id=f.source_id AND r.track='hospital-prices'
      CROSS JOIN commons_sources s ON s.track=r.track AND s.source_id=r.source_id
      WHERE l.id=1 AND s.active=1 AND r.status='reported' AND r.record_type='hospital-price-file'${sameRelease}`)
      .bind(single ? id : JSON.stringify([...requested]), ...args).all<IndexedFileRow>();
    rows = result.results;
    report?.(result.meta?.rows_read ?? 0);
  } catch (error) {
    // Local databases and older snapshots may predate the code-to-filing release.
    if (!(error instanceof Error && /no such table: (?:main\.)?code_price_(?:link_release|link_builds|files)\b/i.test(error.message))) throw error;
    return files;
  }
  for (const row of rows) {
    const requestedId = single ? id : row.file_id;
    if (requestedId && requested.has(requestedId)) files.set(requestedId, row);
  }
  return files;
}
