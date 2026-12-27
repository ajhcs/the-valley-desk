import type { CommonsDb } from "./commons";
import { missingReviewedSchema } from "./commons-records";

// Resolve all three parts in one SQLite snapshot. A pending history rebuild
// or an active dirty source produces no row and cannot reuse a cached answer.
const ready = `SELECT generation FROM commons_answer_epoch JOIN geo_history_ready USING(id)
  WHERE NOT EXISTS (SELECT 1 FROM commons_dirty_sources d CROSS JOIN commons_sources s
    ON s.track=d.track AND s.source_id=d.source_id WHERE s.active=1)`;
const reviewed = `(SELECT json_group_array(json_array(track,source_id,revision,loaded,active,row_count))
  FROM (SELECT track,source_id,revision,loaded,active,row_count FROM commons_sources ORDER BY track,source_id))`;
// Only allow the pre-0021 fallback if the correction tables and their
// invalidation triggers are absent. Dropping a table can leave triggers on others.
const legacy = `SELECT NULL AS generation WHERE NOT EXISTS (SELECT 1 FROM sqlite_master
  WHERE name IN ('commons_answer_epoch','commons_dirty_sources','commons_retired_mappings','retire_answer_cache')
    OR (type='trigger' AND (instr(sql,'commons_answer_epoch') OR instr(sql,'commons_dirty_sources')
      OR instr(sql,'commons_retired_mappings'))))`;

const beforeReviewed = legacy + " AND NOT EXISTS (SELECT 1 FROM sqlite_master WHERE name IN ('commons_sources','commons_records'))";

async function revision(db: CommonsDb, gate = ready, sources = reviewed) {
  const result = await db.prepare(`SELECT generation,
    (SELECT json_group_array(json_array(id,revision,loaded,row_count))
      FROM (SELECT id,revision,loaded,row_count FROM datasets ORDER BY id)) AS sets,
    ${sources} AS sources FROM (${gate})`).all<{ generation: number | null; sets: string; sources: string }>();
  if (result.success === false || result.results.length !== 1) return;
  const row = result.results[0]!;
  if (gate === ready && (row.generation === null || !Number.isSafeInteger(row.generation) || row.generation < 0)) return;
  return { sets: row.sets, sources: row.sources, epoch: gate === ready ? [{ generation: row.generation }] : undefined };
}

async function snapshot(db: CommonsDb) {
  try {
    return await revision(db);
  } catch (error) {
    if (!/no such table: (?:main\.)?commons_answer_epoch\b/i.test(String(error))) throw error;
    try {
      return await revision(db, legacy);
    } catch (legacyError) {
      if (!missingReviewedSchema(legacyError)) throw legacyError;
      return revision(db, beforeReviewed, "'[]'");
    }
  }
}

function rows(json: string, width: number): unknown[][] {
  const data = JSON.parse(json);
  if (!Array.isArray(data) || data.some(row => !Array.isArray(row) || row.length !== width)) throw Error("Invalid revision");
  return data;
}

/** Preserve the original digest, including inactive sources and every revision stamp. */
export async function commonsVersion(db: CommonsDb, build: string, extra = "") {
  try {
    const snapshotRow = await snapshot(db);
    if (!snapshotRow) return undefined;
    const sets = rows(snapshotRow.sets, 4).map(([id, revision, loaded, row_count]) => ({ id, revision, loaded, row_count }));
    const sources = rows(snapshotRow.sources, 6).map(([track, source_id, revision, loaded, active, row_count]) =>
      ({ track, source_id, revision, loaded, active, row_count }));
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([build, extra, sets, sources, snapshotRow.epoch]))));
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}
