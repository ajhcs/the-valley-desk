import {
  createDirectoryCatalog,
  type DirectoryCatalog,
  type DirectoryProject,
  type ProjectSource,
} from "./public-directory-data";
import { rows, type ResearchDb } from "./public-directory-research";
import { defaultCache, type CacheStore } from "./public-directory-cache";

export const projectRecordsSql = "SELECT id,record FROM research_listings WHERE kind='project'";
type StoredProject = { id: string; record: string };
const loading = new WeakMap<ResearchDb, { version: string; work: ReturnType<typeof loadCatalog> }>();
const catalogs = new WeakMap<ResearchDb, { version: string; catalog: DirectoryCatalog }>();

const shippedCatalog = async () => (await import("./public-directory-shipped")).shippedCatalog;

function decodeProject(row: StoredProject): DirectoryProject {
  const project = JSON.parse(row.record);
  if (!project || project.id !== row.id || typeof project.code !== "string" || typeof project.name !== "string") {
    throw new Error("Invalid stored project");
  }
  return project;
}

/**
 * Stored rows that were checked when they were kept, each decoded when a page first needs it.
 * A page about one paper reads a project or none of the thousands.
 */
function storedProjects(records: StoredProject[]): ProjectSource {
  const rows = new Map(records.map(row => [row.id, row]));
  const read = new Map<string, DirectoryProject>();
  const one = (id: string) => {
    const held = read.get(id), row = rows.get(id);
    if (held || !row) return held;
    const project = decodeProject(row);
    read.set(id, project);
    return project;
  };
  return { one, all: () => records.map(row => one(row.id)!) };
}

/** Where the edge cache keeps one revision's project records. The address is never requested. */
const catalogKey = (version: string) => new Request(`https://directory-cache.invalid/project-catalog/${encodeURIComponent(version)}`);
/** A revision names its rows exactly, so its stored copy never goes stale; a day bounds what is kept. */
const catalogSeconds = 86400;

/**
 * The software catalog for one project revision. A warm Worker keeps it in memory. A new Worker
 * takes the stored rows from the edge cache, and only reads the 3,500 project rows from the
 * database when that data centre has no copy of the revision yet.
 */
export async function readProjectCatalog(db: ResearchDb, version?: string, store: CacheStore | undefined = defaultCache(),
  waitUntil?: (task: Promise<unknown>) => void) {
  const current = catalogs.get(db.identity ?? db);
  if (version && current?.version === version) return { catalog: current.catalog, fallback: false, cached: true };
  if (!version) return loadCatalog(db, version, store);

  // Cold misses for the same revision can arrive before the first cache put.
  // Share only the decoded catalog. Each caller still applies its own removals.
  const pending = loading.get(db.identity ?? db);
  if (pending?.version === version) return pending.work;
  const work = loadCatalog(db, version, store, waitUntil);
  loading.set(db.identity ?? db, { version, work });
  try {
    waitUntil?.(work.catch(() => undefined));
    return await work;
  } finally {
    if (loading.get(db.identity ?? db)?.work === work) loading.delete(db.identity ?? db);
  }
}

async function loadCatalog(db: ResearchDb, version: string | undefined, store: CacheStore | undefined,
  waitUntil?: (task: Promise<unknown>) => void) {
  if (version && store) {
    try {
      const kept = await store.match(catalogKey(version));
      const records = kept ? await kept.json() as StoredProject[] : undefined;
      if (Array.isArray(records) && records.length && records.every(row => typeof row?.id === "string" && typeof row.record === "string")) {
        const catalog = createDirectoryCatalog(storedProjects(records));
        catalogs.set(db.identity ?? db, { version, catalog });
        return { catalog, fallback: false, cached: true };
      }
    } catch {
      // An unreadable copy is ignored and replaced below.
    }
  }
  try {
    const records = await rows<StoredProject>(db, projectRecordsSql);
    const catalog = createDirectoryCatalog(records.map(decodeProject));
    if (version) {
      catalogs.set(db.identity ?? db, { version, catalog });
      if (store && records.length) {
        const saving = store.put(catalogKey(version), new Response(JSON.stringify(records.map(({ id, record }) => ({ id, record }))), {
          headers: { "content-type": "application/json", "cache-control": `public, max-age=${catalogSeconds}` },
        })).catch(() => undefined);
        if (waitUntil) waitUntil(saving);
        else await saving;
      }
    }
    return { catalog, fallback: false, cached: false };
  } catch {
    console.warn("directory_project_catalog_unavailable");
    return { catalog: await shippedCatalog(), fallback: true, cached: false };
  }
}

export async function readProject(db: ResearchDb, id: string, removed: Set<string>) {
  if (removed.has(id)) return { project: undefined, fallback: false };
  try {
    const [row] = await rows<StoredProject>(db, projectRecordsSql + " AND id=?", id);
    return { project: row ? decodeProject(row) : undefined, fallback: false };
  } catch {
    console.warn("directory_project_record_unavailable");
    return { project: (await shippedCatalog()).project(id, removed), fallback: true };
  }
}
