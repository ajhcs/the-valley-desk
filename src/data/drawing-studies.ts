import { publicStudy, rows, type ClinicalStudy, type ResearchDb } from "../ingest/public-directory-research";
import { cachedStudiesJSON } from "../ingest/public-projection-cache";

export const studiesRoute = "/api/directory/drawings/studies";

// Two fixed projections per directory generation. Never key a database scan on a reader's filters.
// The listings and visibility/removal triggers invalidate the generation even between refreshes.
export async function studiesDrawing(db: ResearchDb, path: string[]) {
  if (path.length > 1 || (path.length && path[0] !== "cohorts")) return;
  const key = path[0] === "cohorts" ? "cohorts" : "recruitment";
  return cachedStudiesJSON(db.projections, key,
    async () => (await rows<{ generation: string }>(db, "SELECT generation FROM research_current_snapshot"))[0]?.generation,
    async () => key === "cohorts" ? cohorts(db) : recruitment(db));
}

async function recruitment(db: ResearchDb) {
  // Date every comparison against that listing's own source check. Do not advance an
  // old listing's observation to the check date of a different registration.
  const found = await rows<{ record: string }>(db, `SELECT record FROM research_visible
    WHERE kind='study' AND json_extract(record,'$.status')='RECRUITING'
    AND date(json_extract(record,'$.first_posted')) <= date(json_extract(record,'$.checked'),'-5 years')
    ORDER BY id`);
  return { studies: found.map(({ record }) => {
    const { id, title, first_posted, last_updated, checked, sites, status } = publicStudy(JSON.parse(record) as ClinicalStudy);
    return { id, title, first_posted, last_updated, checked, sites, status };
  }) };
}

async function cohorts(db: ResearchDb) {
  // Compact dates and condition strings for the two historical views. No titles, sites,
  // detail blobs or second scan for membership. IDs are the keys into the directory.
  const records = await rows<{ id: string; data: string }>(db, `SELECT id,
    json_extract(record,'$.first_posted','$.checked','$.conditions','$.status','$.type') data
    FROM research_visible WHERE kind='study' ORDER BY id`);
  const dictionary: string[] = [], positions = new Map<string, number>();
  function position(term: string) {
    const hit = positions.get(term);
    if (hit !== undefined) return hit;
    positions.set(term, dictionary.length);
    return dictionary.push(term) - 1;
  }
  const studies = records.map(({ id, data }) => {
    const [posted, checked, terms, status, type] = JSON.parse(data);
    const early = posted >= "2010-01-01" && posted <= "2019-12-31" && ["INTERVENTIONAL", "OBSERVATIONAL"].includes(type);
    return [id, posted, checked, (terms ?? []).map(position), early ? status ?? "UNKNOWN" : null];
  });
  return { dictionary, studies };
}
