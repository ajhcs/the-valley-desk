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
    const [sets, sources] = await Promise.all([
      select("SELECT id,revision,loaded,row_count FROM datasets ORDER BY id"),
      select("SELECT track,source_id,revision,active,row_count FROM commons_sources ORDER BY track,source_id").catch((error) => {
        if (missingReviewedSchema(error)) return [];
        throw error;
      }),
    ]);
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([build, extra, sets, sources]))));
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}
