/** Which kinds of listing are public right now. The directory handler reads this once per request; pages
 *  rendered outside it (support, suggest, connect, error pages) read it through directoryNav, so every
 *  masthead offers the same sections and a hidden kind appears in none of them. */
import { batchRows, rows, type Institution, type ResearchDb } from "./public-directory-research";
import { cacheSeconds, responseRevisionSql, revisionOf } from "./public-directory-cache";
import { regionalDataEnabled } from "./regional-data-read";
import type { DirectoryNav } from "./public-directory-page";

export type DirectoryKinds = {
  hasPubs: boolean; hasStudies: boolean; hasDatasets: boolean; hasRegionalData: boolean;
  /** The regional data switch alone, which still governs removal notices when no record is visible. */
  regionalEnabled?: boolean;
};

export type VisibleKinds = {
  publications: number; studies: number; datasets: number; regionalEnabled: number; regionalData: number;
};

export const visibleKindsSql = `SELECT
  EXISTS(SELECT 1 FROM research_visible WHERE kind='publication') publications,
  EXISTS(SELECT 1 FROM research_visible WHERE kind='study') studies,
  CASE WHEN (SELECT enabled FROM dataset_visibility WHERE id=1)=1
    THEN EXISTS(SELECT 1 FROM research_visible WHERE kind='dataset') ELSE 0 END datasets,
  coalesce((SELECT enabled FROM regional_data_visibility WHERE id=1),0) regionalEnabled,
  CASE WHEN (SELECT enabled FROM regional_data_visibility WHERE id=1)=1
    THEN EXISTS(SELECT 1 FROM research_visible WHERE kind='regional-data') ELSE 0 END regionalData`;

export function directoryKinds(visible: VisibleKinds): DirectoryKinds {
  return {
    hasPubs: visible.publications === 1,
    hasStudies: visible.studies === 1,
    hasDatasets: visible.datasets === 1,
    regionalEnabled: visible.regionalEnabled === 1,
    hasRegionalData: visible.regionalData === 1,
  };
}

/** Small reads almost every page needs, which change only with a removal, a visibility switch or a data load. */
export type SharedReads = {
  readonly revision: string;
  readonly expires: number;
  removed?: Set<string>;
  loadingRemovals?: Promise<Set<string>>;
  kinds?: DirectoryKinds;
  institutions?: Institution[];
};
const shared = new WeakMap<ResearchDb, SharedReads>();

/** A scheduling hint only. The caller still checks the live revision before using any shared data. */
export function hasOpeningReads(db: ResearchDb, needsInstitutions: boolean) {
  const held = shared.get(db);
  return !!held?.removed && !!held.kinds && held.expires > Date.now() && (!needsInstitutions || !!held.institutions);
}

/**
 * What this Worker already read under the revision the request has just read. Triggers change the
 * revision with every removal and visibility switch, so neither outlives one. Imports change it when
 * they refresh the stored counts; the time limit bounds one that has not, as it does for cached pages.
 */
export function sharedReads(db: ResearchDb, revision: string): SharedReads {
  const held = shared.get(db);
  if (held?.revision === revision && held.expires > Date.now()) return held;
  const fresh = { revision, expires: Date.now() + cacheSeconds * 1000 };
  shared.set(db, fresh);
  return fresh;
}

/** The public kinds for a page that has read no revision. A warm Worker reads only the revision, and a
 *  new one reads both in one call. Undefined on an older schema. */
async function sharedKinds(db: ResearchDb): Promise<DirectoryKinds | undefined> {
  if (!db.batch) return undefined;
  try {
    if (shared.get(db)?.kinds) {
      const revision = revisionOf((await rows(db, responseRevisionSql))[0]);
      const kinds = revision && sharedReads(db, revision).kinds;
      if (kinds) return kinds;
    }
    const [[row], [visible]] = await batchRows<[unknown, VisibleKinds]>(db, [[responseRevisionSql], [visibleKindsSql]]);
    const revision = revisionOf(row);
    return revision && visible ? sharedReads(db, revision).kinds = directoryKinds(visible) : undefined;
  } catch (error) {
    if (/no such (?:table|column)/i.test(String(error))) return undefined;
    throw error;
  }
}

/** Reads an optional table added after the core schema; a database without it reads as empty. */
export async function optionalRows<T>(db: ResearchDb, sql: string, ...args: string[]): Promise<T[]> {
  try {
    return await rows<T>(db, sql, ...args);
  } catch (error) {
    if (/no such table/i.test(String(error))) return [];
    throw error;
  }
}

/** One indexed probe per kind, each stopping at its first row. Pass a db that already applies the
 *  publications switch to research_visible. */
export async function readKinds(db: ResearchDb, publicationsEnabled: boolean, requireRegional = false): Promise<DirectoryKinds> {
  let hasPubs = false, hasStudies = false, hasDatasets = false;
  if (publicationsEnabled) {
    try {
      const [visible] = await rows<VisibleKinds>(db, visibleKindsSql);
      if (visible) return directoryKinds(visible);
    } catch (error) {
      if (!/no such table/i.test(String(error))) throw error;
      // Older schemas can lack the optional visibility tables.
    }
    hasPubs = (await rows(db, "SELECT id FROM research_visible WHERE kind='publication' LIMIT 1")).length > 0;
    // The dataset switch is read first, so a hidden collection costs no listing reads. A database
    // without migration 0050 has no switch and no datasets.
    const [visible] = await optionalRows<{ studies: number; datasets: number }>(
      db,
      "SELECT EXISTS(SELECT 1 FROM research_visible WHERE kind='study') studies,CASE WHEN (SELECT enabled FROM dataset_visibility WHERE id=1)=1 THEN EXISTS(SELECT 1 FROM research_visible WHERE kind='dataset') ELSE 0 END datasets",
    );
    hasStudies = visible
      ? visible.studies === 1
      : (await rows(db, "SELECT id FROM research_visible WHERE kind='study' LIMIT 1")).length > 0;
    hasDatasets = visible?.datasets === 1;
  }
  const regionalEnabled = await regionalDataEnabled(db, requireRegional);
  const hasRegionalData = regionalEnabled
    && (await rows(db, "SELECT id FROM research_visible WHERE kind='regional-data' LIMIT 1")).length > 0;
  return { hasPubs, hasStudies, hasDatasets, hasRegionalData, regionalEnabled };
}

/** `commons` says the data commons database is bound; its link shows only while regional data is public. */
export const navFor = (kinds: DirectoryKinds, at?: string, commons = false): DirectoryNav => ({
  publications: kinds.hasPubs, studies: kinds.hasStudies, datasets: kinds.hasDatasets || kinds.hasRegionalData,
  commons: commons && kinds.hasRegionalData, at,
});

/** The masthead sections for a page rendered outside the directory handler. A missing or failing
 *  database offers only what never hides: software and the about page. */
export async function directoryNav(db: ResearchDb | undefined, publicationsEnabled: boolean, commons = false): Promise<DirectoryNav> {
  if (!db) return {};
  try {
    const kinds = publicationsEnabled ? await sharedKinds(db) : undefined;
    return navFor(kinds ?? await readKinds(db, publicationsEnabled), undefined, commons);
  } catch {
    return {};
  }
}
