import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readProjectCatalog } from "../src/ingest/public-directory-store";
import { noProjects } from "../src/ingest/public-directory-data";
import { renderDirectoryPage } from "../src/ingest/public-directory-page";
import { shippedCatalog } from "../src/ingest/public-directory-shipped";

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
