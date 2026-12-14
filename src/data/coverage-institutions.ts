import { rows, type Institution, type ResearchDb } from "../ingest/public-directory-research";
import { countyNames } from "./commons-query";
import { choose, type Frame, type Row, type Selection } from "./coverage-model";

export type DirectoryContext = { VALLEY_DESK_DB?: ResearchDb; PUBLICATIONS_PUBLIC_ENABLED?: string };
type Counts = { id: string; kind: string; works: number; first: string | null; last: string | null };

async function institutionCounts(db: ResearchDb, publications: boolean) {
  const kinds = publications ? "'project','publication','study','dataset'" : "'project'";
  // Read the stamp and totals in the same SQL snapshot. Older schemas, a
  // removal, a partial refresh or an empty summary all take the live path.
  try {
    const stored = await rows<Counts>(db, `SELECT scope_value AS id,kind,works,first,last
      FROM research_summary_kinds WHERE scope_field='institution' AND kind IN (${kinds})
      AND EXISTS (SELECT 1 FROM research_current_snapshot)`);
    if (stored.length) return stored;
  } catch { /* The live query enforces the same visibility checks. */ }
  return rows<Counts>(db, `SELECT f.value AS id,v.kind,count(DISTINCT v.group_id) AS works,
        min(nullif(v.activity,'')) AS first,max(nullif(v.activity,'')) AS last
      FROM research_facets f JOIN research_visible v ON v.id=f.id
      WHERE f.field='institution' AND v.kind IN (${kinds})
      GROUP BY f.value,v.kind`);
}

/** Count the directory's visible, deduplicated works. No name joins to provider or filer identities.
 * A site in two counties gives two roster entries. Never allocate the works themselves to either county. */
export async function institutionFrame(env: DirectoryContext, s: Selection): Promise<Frame> {
  const db = env.VALLEY_DESK_DB;
  if (!db) throw new Error("Research directory unavailable");
  const publications = env.PUBLICATIONS_PUBLIC_ENABLED === "true";
  // The public view applies study/dataset switches and individual removals. The directory's
  // separate publications switch excludes all three collections when it is disabled.
  const [removals, refs, counts] = await Promise.all([
    rows<{github_id: string}>(db, "SELECT github_id FROM public_directory_removals"),
    rows<{record: string}>(db, "SELECT record FROM research_institutions ORDER BY id"),
    institutionCounts(db, publications),
  ]);
  if (removals.some(r => typeof r.github_id !== "string")) throw new Error("Invalid removal record");
  const kinds = [
    { id: "project", label: "Software" }, { id: "publication", label: "Publications" },
    { id: "study", label: "Clinical studies" }, { id: "dataset", label: "Research datasets" },
  ].filter(k => counts.some(c => c.kind === k.id));
  const questions = [{ id: "any", label: "Any visible research" }, ...kinds];
  const question = choose(questions,s.question);
  const entries = refs.flatMap(({record}): Row[] => {
    const ref: Institution = JSON.parse(record);
    const items = counts.filter(c => c.id === ref.id);
    const href = "/discover/institution/" + encodeURIComponent(ref.id);
    const evidence = kinds.map(k => {
      const hit = items.find(c => c.kind === k.id);
      return { label: k.label, result: hit ? hit.works.toLocaleString("en-US") + (hit.works === 1 ? " work" : " works") : "No visible listing",
        period: [hit?.first, hit?.last !== hit?.first && hit?.last].filter(Boolean).join(" – ") || undefined,
        href: hit ? href + "?kind=" + k.id : undefined };
    });
    const found = items.some(c => question.id === "any" || c.kind === question.id);
    return Object.entries(countyNames).flatMap(([county,name]) => {
      const sites = ref.sites.filter(site => site.county === name);
      if (!sites.length) return [];
      return [{ id: ref.id, name: ref.name, county, context: sites.map(site => site.place).join(", "),
        keywords: [...ref.aliases, ...sites.map(site => site.name)].join(" "), result: found ? "Listed" : "No visible listing",
        found, missing: found ? [] : [question.label], evidence, href: items.length ? href : undefined,
        next: found ? "Check the stated affiliation and activity date on each work before assigning it to a campus." :
          "Check the institution’s own research catalog and verify the regional connection before adding a listing." }];
    });
  });
  return { questions, question, rows: entries,
    description: "Directory institutions with a documented site in the county. Each institution counts once per county.",
    limitation: "The works and source dates describe the whole institution. An affiliation alone cannot locate the work at a specific site. Only visible listings count." };
}
