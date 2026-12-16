import type { CommonsDb } from "../data/commons";
import { dataVersion, defaultCache } from "./public-directory-cache";
import { readKinds, navFor, type DirectoryKinds } from "./public-directory-kinds";
import { readStoredSummary, rows, type ResearchDb, type ListingKind } from "./public-directory-research";
import { cachedProjection } from "./public-projection-cache";
import type { DirectoryNav } from "./public-directory-page";

export type Totals = Partial<Record<ListingKind, number>>;
export type Coverage = {
  totals: Totals;
  institutions?: number;
  hospitals?: number;
  week?: { from: string; through: string; listings: number; additions: number };
};
export type ImpactEnv = {
  VALLEY_DESK_DB?: ResearchDb;
  VALLEY_DATA_DB?: CommonsDb;
  PUBLICATIONS_PUBLIC_ENABLED?: string;
  CF_VERSION_METADATA?: { id?: string };
};

export const utcDay = (date: Date) => date.toISOString().slice(0, 10);
export function completedDays(now: Date, days: number) {
  const before = (n: number) => utcDay(new Date(now.getTime() - n * 86400000));
  return { from: before(days), through: before(1) };
}

type KindTotal = { kind: ListingKind; works: number; institutions: number | null };
async function directoryTotals(db: ResearchDb, kinds: DirectoryKinds, visible: string, full: boolean) {
  // The same guarded snapshots and version grouping used by the public directory.
  // With publications off, even a complete snapshot would include private kinds.
  const stored = kinds.hasPubs && await readStoredSummary(db, (guard, withoutDatasets) => {
    const facets = withoutDatasets ? "research_summary_facets_without_datasets" : "research_summary_facets";
    const institutions = full ? `(SELECT count(*) FROM ${facets}
      WHERE scope_field='' AND scope_value='' AND field='institution' AND n>0)` : "NULL";
    return rows<KindTotal>(db, `SELECT kind,works,${institutions} AS institutions
      FROM research_summary_kinds WHERE scope_field='' AND scope_value='' AND kind IN (${visible})${guard}`);
  });
  if (stored && stored.length) return stored;
  const institutions = full ? `(SELECT count(DISTINCT f.value) FROM research_facets f JOIN research_visible r ON r.id=f.id
    WHERE f.field='institution' AND r.kind IN (${visible}))` : "NULL";
  return rows<KindTotal>(db, `SELECT kind,count(DISTINCT group_id) AS works,${institutions} AS institutions
    FROM research_visible WHERE kind IN (${visible}) GROUP BY kind`);
}

async function weeklyChanges(db: ResearchDb, visible: string, now: Date) {
  const { from, through } = completedDays(now, 7);
  // Both ranges use their own index. Collapse versions and the overlap of
  // source activity with directory additions before counting listings.
  const [week] = await rows<{ listings: number; additions: number }>(db, `
    SELECT count(*) listings,coalesce(sum(is_new),0) additions FROM (
      SELECT kind,group_id,max(entered) is_new FROM (
        SELECT kind,group_id,1 entered FROM research_visible
          WHERE added BETWEEN ? AND ? AND date(added,'+0 days')=added AND kind IN (${visible})
        UNION ALL
        SELECT kind,group_id,0 FROM research_visible
          WHERE activity BETWEEN ? AND ? AND date(activity,'+0 days')=activity AND kind IN (${visible})
      ) GROUP BY kind,group_id
    )`, from, through, from, through);
  return week && { ...week, from, through };
}

/** The roster is a separate database. A lookup failure must never become a zero or a stale count. */
async function hospitalCount(db: CommonsDb) {
  const { results } = await db.prepare("SELECT sum(in_hospital_denominator) AS n FROM hospital_coverage_sites").all<{ n: number | null }>();
  return results[0]?.n ?? undefined;
}

export async function readCoverage(env: ImpactEnv, full: boolean, now = new Date()): Promise<{ coverage: Coverage; nav: DirectoryNav }> {
  const db = env.VALLEY_DESK_DB;
  const empty = { coverage: { totals: {} }, nav: {} };
  if (!db) return empty;
  const publications = env.PUBLICATIONS_PUBLIC_ENABLED === "true";
  const kinds = await readKinds(db, publications).catch(() => undefined);
  if (!kinds) return empty;
  const nav = navFor(kinds, undefined, !!env.VALLEY_DATA_DB);
  const visible = ["'project'", kinds.hasPubs && "'publication'", kinds.hasStudies && "'study'",
    kinds.hasDatasets && "'dataset'", kinds.hasRegionalData && "'regional-data'"].filter(Boolean).join(",");
  const store = defaultCache(), build = env.CF_VERSION_METADATA?.id;
  // One revision read for both projections. A failure in either projection should
  // neither suppress the other nor cache a partial result for a later request.
  const cache = store && build ? { store, build } : undefined;
  const revision = cache ? dataVersion(db, cache.build) : Promise.resolve(undefined);
  const [coverage, week, hospitals] = await Promise.all([
    cachedProjection<Coverage>(cache, "impact-totals", [visible, full], () => revision, async () => {
      const totals = await directoryTotals(db, kinds, visible, full);
      return {
        totals: Object.fromEntries(totals.map(({ kind, works }) => [kind, works])),
        institutions: totals[0]?.institutions ?? undefined,
      };
    }).catch(() => empty.coverage),
    full ? cachedProjection(cache, "impact-week", [visible, utcDay(now)], () => revision,
      () => weeklyChanges(db, visible, now)).catch(() => undefined) : undefined,
    full && nav.commons && env.VALLEY_DATA_DB ? hospitalCount(env.VALLEY_DATA_DB).catch(() => undefined) : undefined,
  ]);
  return { coverage: { ...coverage, week, hospitals }, nav };
}
