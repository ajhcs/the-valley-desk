import type { CommonsDb } from "./commons";
import { missingReviewedSchema } from "./commons-records";

/**
 * What the cached commons responses were built from: the build, every dataset's revision and every
 * reviewed source's revision and state. A load, a removal or a deploy changes it, so a cached
 * response is never served past one. About two hundred rows; undefined when it cannot be read.
 */
export async function commonsVersion(db: CommonsDb, build: string, extra = "") {
  const select = async (sql: string) => (await db.prepare(sql).all()).results;
  try {
    const [sets, sources, epoch] = await Promise.all([
      select("SELECT id,revision,loaded,row_count FROM datasets ORDER BY id"),
      select("SELECT track,source_id,revision,loaded,active,row_count FROM commons_sources ORDER BY track,source_id").catch((error) => {
        if (missingReviewedSchema(error)) return [];
        throw error;
      }),
      // A correction can precede the next versioned load. While history
      // is invalid, successive same-version edits must all read live.
      select(`SELECT generation FROM commons_answer_epoch JOIN geo_history_ready USING(id)
        WHERE NOT EXISTS (SELECT 1 FROM commons_dirty_sources d CROSS JOIN commons_sources s
          ON s.track=d.track AND s.source_id=d.source_id WHERE s.active=1)`).catch((error) => {
        if (/no such table: (?:main\.)?commons_answer_epoch\b/i.test(String(error))) return undefined;
        throw error;
      }),
    ]);
    if (epoch && epoch.length !== 1) return undefined;
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([build, extra, sets, sources, epoch]))));
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}
