import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readProjectCatalog } from "../src/ingest/public-directory-store";
import { createDirectoryCatalog, lastActivity, noProjects } from "../src/ingest/public-directory-data";
import { renderDirectoryPage } from "../src/ingest/public-directory-page";
import { shippedCatalog } from "../src/ingest/public-directory-shipped";
import { fields, optionsFor } from "../src/ingest/public-directory-research";

test("filter options skip lab grouping and leave published labs available to later pages", () => {
  const all = shippedCatalog.projects(new Set());
  const catalog = createDirectoryCatalog(all);
  const baseline = createDirectoryCatalog(all);
  const removed = new Set<string>();
  const published = baseline.publishedEntities(removed);
  assert.ok(published.some(entity => entity.kind === "lab"));
  const choices = optionsFor(catalog, removed, []);
  for (const kind of fields) {
    const names = published.filter(entity => entity.kind === kind).map(entity => [entity.slug, entity.name]);
    for (const [key, name] of names) assert.equal(choices[kind].get(key), name);
  }
  assert.deepEqual(catalog.publishedEntities(removed), published);
  for (const p of all) removed.add(p.id);
  assert.deepEqual(catalog.publishedEntities(removed, fields),
    baseline.publishedEntities(removed).filter(entity => entity.kind !== "lab"));
});

test("the response can use a verified catalog before its edge copy finishes", async () => {
  const [sample] = shippedCatalog.projects(new Set());
  const stored = [{ id: sample.id, record: JSON.stringify(sample) }];
  const db = { prepare: () => ({ all: async () => ({ results: stored }) }) } as never;
  const tasks: Promise<unknown>[] = [];
  let finish!: () => void;
  const writing = new Promise<void>(resolve => { finish = resolve; });
  let started = false;
  const store = {
    match: async () => undefined,
    put: async () => { started = true; await writing; throw Error("edge unavailable"); },
  };
  try {
    const cold = await readProjectCatalog(db, "pending", store, task => tasks.push(task));
    assert.equal(started, true);
    assert.equal(tasks.length, 2);
    assert.equal(cold.fallback, false);
    assert.equal((await readProjectCatalog(db, "pending", store)).catalog, cold.catalog);
  } finally {
    finish();
    await Promise.all(tasks);
  }
});

test("a new Worker takes the project catalog from the edge cache, not the database", async () => {
  const [sample] = shippedCatalog.projects(new Set());
  const stored = [{ id: sample.id, record: JSON.stringify(sample) }];
  const kept = new Map<string, Response>();
  const store = {
    match: async (key: Request) => kept.get(key.url)?.clone(),
    put: async (key: Request, response: Response) => { kept.set(key.url, response); },
  };
  const database = () => {
    const state = { reads: 0 };
    const db = { prepare: () => ({ all: async () => { state.reads++; return { results: stored }; }, bind() { return this; } }) } as never;
    return { db, state };
  };

  const first = database();
  const cold = await readProjectCatalog(first.db, "rev-1", store);
  assert.deepEqual([cold.cached, cold.fallback, first.state.reads, kept.size], [false, false, 1, 1]);
  assert.equal((await readProjectCatalog(first.db, "rev-1", store)).cached, true, "the same Worker keeps it in memory");
  assert.equal(first.state.reads, 1);

  // Another Worker has no memory of it and finds the stored rows.
  const second = database();
  const warm = await readProjectCatalog(second.db, "rev-1", store);
  assert.deepEqual([warm.cached, second.state.reads], [true, 0]);
  assert.deepEqual(warm.catalog.projects(new Set()).map((p) => p.id), cold.catalog.projects(new Set()).map((p) => p.id));

  // A new revision is read again and stored beside the old one.
  const changed = await readProjectCatalog(second.db, "rev-2", store);
  assert.deepEqual([changed.cached, second.state.reads, kept.size], [false, 1, 2]);

  // A damaged copy is ignored, and no version means no cache at all.
  kept.set([...kept.keys()][0], new Response("not json"));
  const third = database();
  assert.equal((await readProjectCatalog(third.db, "rev-1", store)).cached, false);
  assert.equal(third.state.reads, 1);
  const fourth = database();
  await readProjectCatalog(fourth.db, undefined, store);
  assert.equal(fourth.state.reads, 1);
});

test("a catalog read from stored rows answers as one built from the projects", async () => {
  const all = shippedCatalog.projects(new Set());
  const stored = all.map((p) => ({ id: p.id, record: JSON.stringify(p) }));
  const kept = new Map<string, Response>();
  const store = {
    match: async (key: Request) => kept.get(key.url)?.clone(),
    put: async (key: Request, response: Response) => { kept.set(key.url, response); },
  };
  const db = { prepare: () => ({ all: async () => ({ results: stored }), bind() { return this; } }) } as never;
  await readProjectCatalog(db, "rev-1", store);
  // A new Worker decodes the kept rows only as pages ask for them.
  const lazy = (await readProjectCatalog({ prepare: () => { throw new Error("no database read expected"); } } as never, "rev-1", store)).catalog;
  const built = createDirectoryCatalog(all);
  const now = new Date("2026-12-17T12:00:00Z");
  const removed = new Set([all[3].id, all[40].id]);
  const sample = [all[0], all[3], all[17], all[250], all.at(-1)!];
  for (const gone of [new Set<string>(), removed]) {
    assert.deepEqual(lazy.project(sample[1].id, gone), built.project(sample[1].id, gone));
    assert.deepEqual(lazy.publishedEntities(gone), built.publishedEntities(gone));
    assert.deepEqual(lazy.projects(gone).map((p) => p.id), built.projects(gone).map((p) => p.id));
    assert.deepEqual(lazy.home(gone, now), built.home(gone, now));
    for (const p of sample) assert.deepEqual(lazy.related(p, gone), built.related(p, gone));
    for (const query of ["", "q=python&sort=relevance", "language=R&sort=stars", "sort=created&page=2", "paper=1&since=2024-01-01", "tag=bioinformatics&year=2025"]) {
      assert.deepEqual(lazy.list(gone, new URLSearchParams(query), now), built.list(gone, new URLSearchParams(query), now), query);
    }
    for (const entity of built.publishedEntities(gone)) {
      assert.equal(lazy.entityHref(entity.kind, entity.name), built.entityHref(entity.kind, entity.name));
      assert.deepEqual(lazy.entityAt(entity.kind, decodeURIComponent(entity.slug), gone), entity);
    }
  }
  // A removal still takes effect at once on a catalog that has already been read.
  assert.equal(lazy.project(sample[2].id, new Set([sample[2].id])), undefined);
});

test("dates are read as the calendar reads them", () => {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  for (const year of [1900, 2000, 2023, 2024, 2100]) {
    for (let month = 0; month <= 13; month++) {
      for (let day = 0; day <= 32; day++) {
        const value = `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
        const date = new Date(`${value}T00:00:00Z`);
        const valid = Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
        assert.equal(lastActivity({ pushed: value } as never), valid ? value : "", value);
      }
    }
  }
});

test("pages without projects never read a catalog, and only the fallback loads the shipped list", () => {
  const untouchable = new Proxy({}, { get() { throw new Error("catalog read"); } }) as typeof noProjects;
  const views: Parameters<typeof renderDirectoryPage>[0][] = [
    { kind: "research", title: "T", summary: "S", path: "/discover/data", content: "<p>x</p>" },
    { kind: "methodology", publications: true }, { kind: "retired", section: "news" }, { kind: "not-found" }, { kind: "unavailable" }, { kind: "removed" },
  ];
  for (const view of views) {
    assert.equal(renderDirectoryPage(view, untouchable, "https://example.org", "n"), renderDirectoryPage(view, noProjects, "https://example.org", "n"));
  }
  // Reading the shipped list costs more CPU time than a page, so nothing loads it on import.
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.(ts|tsx|js)$/.test(f));
  for (const file of files) {
    const source = readFileSync(join("src", file), "utf8");
    if (!file.endsWith("public-directory-shipped.ts")) assert.doesNotMatch(source, /public-directory-projects\.json/, file);
    assert.doesNotMatch(source, /from\s+["'][./]+(?:ingest\/)?public-directory-shipped["']/, file);
  }
});
