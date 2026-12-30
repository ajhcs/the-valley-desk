import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import worker from "../worker.js";
import { servePublicDirectory } from "../src/ingest/public-directory";
import { createDirectoryCatalog } from "../src/ingest/public-directory-data";
import { directoryNav } from "../src/ingest/public-directory-kinds";
import { optionsFor } from "../src/ingest/public-directory-research";
import { projectRecordsSql } from "../src/ingest/public-directory-store";

const study = {
  id: "NCT00000001", title: "Cardiac care study", type: "OBSERVATIONAL", status: "COMPLETED", phases: [],
  first_posted: "2026-01-05", last_updated: "2026-11-18", conditions: ["Cardiac disease"],
  sites: [{ facility: "Example clinic", city: "Philadelphia", state: "PA", zip: "19104", county: "Philadelphia", status: "COMPLETED" }],
  institutions: ["uni"], counties: ["Philadelphia"], source: "https://clinicaltrials.gov/study/NCT00000001",
  url: "https://clinicaltrials.gov/study/NCT00000001", label: "Verified", connection: "A study site is in the region.",
  added: "2026-11-21", checked: "2026-11-21",
};
const dataset = {
  id: "geo:GSE990001", title: "Cardiac care dataset", summary: "Cardiac expression profiles", data_type: "other", access: "open",
  repository: "GEO", accessions: ["GSE990001"], url: "https://example.org/geo", institutions: ["uni"], counties: ["Philadelphia"],
  papers: ["pmid:1"], released: "2026-02-01", label: "Verified", connection: "Its paper is from the region.", checked: "2026-11-21", added: "2026-11-21",
};
const paper = {
  id: "pmid:1", title: "Cardiac care paper", type: "article", venue: "Example journal", published: "2026-03-01", pmid: "1",
  added: "2026-11-21", checked: "2026-11-21", topic: "Clinical care", terms: [], authors: [{ name: "A. Author" }],
  institutions: ["uni"], counties: ["Philadelphia"], projects: [], label: "Verified", connection: "An author is in the region.",
  url: "https://example.org/paper", source: "https://example.org/paper",
};

/** A directory with one paper, study and dataset. Every database call is recorded by its SQL. */
function directory(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  for (const file of readdirSync("migrations").sort())
    if (file >= "0046" && file.endsWith(".sql")) sqlite.exec(readFileSync("migrations/" + file, "utf8"));
  sqlite.prepare("INSERT INTO research_institutions(id,record) VALUES(?,?)").run("uni", JSON.stringify({ id: "uni", name: "Example University", aliases: [], sites: [] }));
  const insert = sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
  for (const [kind, record, day] of [["publication", paper, "2026-03-01"], ["study", study, "2026-11-18"], ["dataset", dataset, "2026-02-01"]] as const)
    insert.run(record.id, kind, record.title, record.added, day, "clinical-care", record.id, record.title, JSON.stringify(record),
      JSON.stringify({ county: ["philadelphia"], topic: ["clinical-care"], institution: ["uni"] }));
  sqlite.exec("UPDATE study_visibility SET enabled=1; UPDATE dataset_visibility SET enabled=1");
  sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));

  const calls: string[][] = [];
  const fail: { batch?: boolean; sql?: RegExp } = {};
  type Statement = { sql: string; read(): { results: unknown[] } };
  const check = (sql: string) => { if (fail.sql?.test(sql)) throw new Error("Read failed"); };
  const env = {
    DIRECTORY_PUBLIC_ENABLED: "true", PUBLICATIONS_PUBLIC_ENABLED: "true", BUILD_SHA: "test",
    VALLEY_DESK_DB: {
      async batch(statements: Statement[]) {
        calls.push(statements.map(({ sql }) => sql));
        if (fail.batch && statements[0]!.sql.includes("public_directory_removals")) throw new Error("Batch unavailable");
        return statements.map((statement) => statement.read());
      },
      prepare(sql: string) {
        const bind = (...args: (number | string)[]) => {
          const read = () => { check(sql); return { results: sqlite.prepare(sql).all(...args) }; };
          return { sql, read, all: async () => { calls.push([sql]); return read(); } };
        };
        return { ...bind(), bind };
      },
    },
  };
  const entries = new Map<string, Response>();
  const previous = (globalThis as { caches?: unknown }).caches;
  (globalThis as { caches?: unknown }).caches = { default: {
    match: async (request: Request) => entries.get(request.url)?.clone(),
    put: async (request: Request, response: Response) => { entries.set(request.url, response.clone()); },
  } };
  t.after(() => { (globalThis as { caches?: unknown }).caches = previous; sqlite.close(); });
  /** Renders a page past the cache and masks its one-time nonce. A new Worker has a database binding it has not read from. */
  const render = async (path: string, warm = false) => {
    entries.clear();
    calls.length = 0;
    const response = await worker.fetch(new Request("https://example.org" + path), warm ? env : { ...env, VALLEY_DESK_DB: { ...env.VALLEY_DESK_DB } }, {});
    return { status: response.status, body: (await response.text()).replace(/nonce="[^"]+"/g, "nonce") };
  };
  const cached = (path: string) => worker.fetch(new Request("https://example.org" + path), env, {});
  const get = (path: string) => cached(path).then((response: Response) => response.status);
  return { sqlite, env, calls, fail, render, get, cached, entries };
}

const records = [
  { kind: "publication", path: "/discover/publication/pmid%3A1", api: "/api/directory/publications/pmid%3A1", id: paper.id, removals: "publication_removals", unknown: "pmid%3A2" },
  { kind: "study", path: "/discover/study/NCT00000001", api: "/api/directory/studies/NCT00000001", id: study.id, removals: "study_removals", unknown: "NCT00000002" },
  { kind: "dataset", path: "/discover/dataset/geo%3AGSE990001", api: "/api/directory/datasets/geo%3AGSE990001", id: dataset.id, removals: "dataset_removals", unknown: "geo%3AGSE2" },
];
const lists = ["/", "/discover/works", "/discover/works?kind=study", "/discover/new", "/discover/updates.xml", "/discover/datasets",
  "/discover/institution/uni", "/discover/county/philadelphia", "/discover/topic/clinical-care", "/discover/institution/uni?kind=study",
  "/api/directory/listings", "/api/directory/publications", "/api/directory/studies", "/api/directory/datasets", "/sitemap.xml", "/llms.txt"];

test("a page reads project removals, visible kinds and its own record in its first database call", async (t) => {
  const { calls, render } = directory(t);
  for (const { path, api, removals } of records) {
    for (const url of [path, api]) {
      const page = await render(url);
      assert.equal(page.status, 200, url);
      const opening = calls.find((sql) => sql.length > 1)!;
      assert.match(opening[0]!, /public_directory_removals/, url);
      assert.ok(opening.some((sql) => sql.includes(removals + " WHERE id=?")), url + " reads its removal with the record");
      const alone = calls.filter((sql) => sql !== opening).flat();
      assert.ok(!alone.some((sql) => sql.includes(removals + " WHERE id=?") || /^SELECT record FROM research_visible WHERE kind='\w+' AND id=\?$/.test(sql)), url + " reads neither again");
    }
  }
  for (const url of lists) {
    assert.equal((await render(url)).status, 200, url);
    const reads = calls.flat();
    for (const once of ["SELECT github_id FROM public_directory_removals", "SELECT record FROM research_institutions ORDER BY id"])
      assert.ok(reads.filter((sql) => sql === once).length <= 1, url + " repeats " + once);
    assert.ok(!calls.some((sql) => sql.length === 1 && /FROM (public_directory_removals|research_institutions)\b/.test(sql[0]!)), url);
  }
});

test("pages are the same when the first call fails and each read runs alone", async (t) => {
  const { fail, render } = directory(t);
  const missing = records.map(({ path, unknown }) => path.replace(/[^/]+$/, unknown));
  for (const url of [...records.flatMap(({ path, api }) => [path, api]), ...lists, ...missing, "/discover/study/nope", "/discover/dataset/geo%3AGSE990001/more",
    "/discover/institution/nowhere", "/discover/study/%E0%A4%A"]) {
    fail.batch = false;
    const together = await render(url);
    assert.equal(together.status, lists.includes(url) || records.some(({ path, api }) => url === path || url === api) ? 200 : 404, url);
    fail.batch = true;
    assert.deepEqual(await render(url), together, url);
  }
});

test("removals and visibility switches apply at once, with or without the first call", async (t) => {
  const { sqlite, fail, render, get } = directory(t);
  for (const batch of [false, true]) {
    fail.batch = batch;
    for (const { path, api, id, removals } of records) {
      assert.equal(await get(path), 200, path);
      assert.equal(await get(path), 200, path + " from the cache");
      sqlite.prepare(`INSERT INTO ${removals}(id) VALUES(?)`).run(id);
      assert.equal(await get(path), 410, path);
      assert.equal(await get(api), 410, api);
      assert.ok(!(await render("/api/directory/listings")).body.includes(id), path + " leaves the list");
      sqlite.prepare(`DELETE FROM ${removals} WHERE id=?`).run(id);
      assert.equal(await get(path), 200, path + " restored");
    }
    // A hidden dataset is absent even when it was also removed, so its removal notice stays private.
    sqlite.exec("UPDATE dataset_visibility SET enabled=0");
    sqlite.prepare("INSERT INTO dataset_removals(id) VALUES(?)").run(dataset.id);
    assert.equal(await get(records[2]!.path), 404);
    sqlite.exec("DELETE FROM dataset_removals; UPDATE dataset_visibility SET enabled=1");
    for (const [kind, path] of [["study", records[1]!.path], ["dataset", records[2]!.path]] as const) {
      sqlite.exec(`UPDATE ${kind}_visibility SET enabled=0`);
      assert.equal(await get(path), 404, path + " hidden");
      sqlite.exec(`UPDATE ${kind}_visibility SET enabled=1`);
      assert.equal(await get(path), 200, path + " shown again");
    }
  }
});

test("an unreadable removal list or record closes the page instead of showing it", async (t) => {
  const { fail, render } = directory(t);
  fail.sql = /^SELECT github_id FROM public_directory_removals$/;
  for (const url of [...records.map(({ path }) => path), "/discover/institution/uni", "/api/directory/listings"])
    assert.equal((await render(url)).status, 503, url);
  for (const { path, removals } of records) {
    fail.sql = new RegExp(removals + " WHERE id=\\?");
    assert.equal((await render(path)).status, 503, path);
  }
  // The list and the stored counts beside it are read together. Either failing leaves no loose error.
  const unhandled: unknown[] = [];
  const note = (error: unknown) => { unhandled.push(error); };
  process.on("unhandledRejection", note);
  try {
    for (const failure of [/ORDER BY activity/, /ORDER BY activity|research_summary_kinds|count\(/]) {
      fail.sql = failure;
      for (const url of ["/discover/institution/uni", "/discover/county/philadelphia", "/discover/works"])
        assert.equal((await render(url)).status, 503, url);
    }
    await new Promise((done) => setTimeout(done, 20));
    assert.deepEqual(unhandled, []);
  } finally { process.off("unhandledRejection", note); }
});

const sharedSql = /FROM public_directory_removals$|\) publications,|^SELECT record FROM research_institutions/;
const revisionSql = /^SELECT response_revision/;

test("a warm Worker renders the same pages without repeating the reads they share", async (t) => {
  const { calls, render } = directory(t);
  const urls = [...records.flatMap(({ path, api }) => [path, api]), ...lists, "/discover/suggest", "/discover/data"];
  const fresh = new Map<string, unknown>();
  for (const url of urls) fresh.set(url, await render(url));
  for (const url of urls) await render(url, true);
  for (const url of urls) {
    assert.deepEqual(await render(url, true), fresh.get(url), url);
    assert.deepEqual(calls.flat().filter((sql) => sharedSql.test(sql)), [], url);
    assert.equal(calls.flat().filter((sql) => revisionSql.test(sql)).length, 1, url + " reads the revision once");
  }
});

test("a warm Worker applies removals, visibility switches and refreshed institutions on the next request", async (t) => {
  const { sqlite, render } = directory(t);
  const project = { id: "77", name: "Cardiac care toolkit", code: "https://github.com/example/toolkit", purpose: "Cardiac care", topic: "Clinical care", label: "Listed", institution: "Example University", added: "2026-11-21" };
  sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)").run(project.id, "project", project.name, project.added, "", "clinical-care", project.id, project.name, JSON.stringify(project), "{}");
  const home = async () => (await render("/api/directory/listings", true)).body.includes(project.name);
  assert.equal(await home(), true);
  sqlite.exec("INSERT INTO public_directory_removals(github_id) VALUES('77')");
  assert.equal(await home(), false, "a removed project leaves at once");
  assert.equal((await render("/api/directory/projects/77", true)).status, 410);
  sqlite.exec("DELETE FROM public_directory_removals");
  assert.equal(await home(), true);

  // Pages inside and outside the directory handler offer the same sections.
  for (const url of ["/discover/new", "/discover/suggest", "/discover/data"]) {
    const offers = async () => /<nav class="desk-primary.*?<\/nav>/s.exec((await render(url, true)).body)![0].includes("kind=study");
    assert.equal(await offers(), true, url);
    assert.equal(await offers(), true, url);
    sqlite.exec("UPDATE study_visibility SET enabled=0");
    assert.equal(await offers(), false, url + " hides the section at once");
    sqlite.exec("UPDATE study_visibility SET enabled=1");
    assert.equal(await offers(), true, url);
  }

  const named = async (name: string) => (await render(records[1]!.path, true)).body.includes(name);
  assert.equal(await named("Example University"), true);
  sqlite.exec("UPDATE research_institutions SET record=json_set(record,'$.name','Renamed University')");
  sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
  assert.equal(await named("Renamed University"), true, "the refresh that ends an import changes the revision");
  // Without that refresh the old name lasts no longer than a cached page.
  sqlite.exec("UPDATE research_institutions SET record=json_set(record,'$.name','Later University')");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 301_000 });
  assert.equal(await named("Later University"), true);
});

test("the masthead sections are read once per revision, and never guessed", async (t) => {
  const { sqlite, env, calls, fail } = directory(t);
  const db = env.VALLEY_DESK_DB as never;
  const nav = async () => { calls.length = 0; return directoryNav(db, true); };
  const first = await nav();
  assert.equal(first.studies, true);
  assert.deepEqual(calls.map((sql) => sql.length), [2], "a new Worker reads the revision and the sections in one call");
  assert.deepEqual(await nav(), first);
  assert.ok(calls.length === 1 && calls[0]!.length === 1 && revisionSql.test(calls[0]![0]!));
  fail.sql = revisionSql;
  assert.deepEqual(await nav(), {}, "an unreadable revision offers only what never hides");
  assert.equal(calls.length, 1, "and is not retried");
  fail.sql = undefined;
  sqlite.exec("DELETE FROM directory_project_revision; UPDATE study_visibility SET enabled=0");
  assert.equal((await nav()).studies, false, "a database without a revision is read directly");
  sqlite.exec("DROP TABLE directory_project_revision");
  assert.equal((await nav()).studies, false);
});

test("a data page reads its own data without waiting for the masthead", async (t) => {
  const { env } = directory(t);
  let started = () => {};
  const data = new Promise<boolean>((resolve) => { started = () => resolve(true); });
  const batch = env.VALLEY_DESK_DB.batch;
  let together = false;
  env.VALLEY_DESK_DB.batch = async (statements) => {
    together = await Promise.race([data, new Promise<boolean>((resolve) => setTimeout(resolve, 500, false))]);
    return batch(statements);
  };
  const empty = { all: async () => { started(); return { results: [] }; } };
  const response = await worker.fetch(new Request("https://example.org/discover/data?view=prices"),
    { ...env, VALLEY_DATA_DB: { prepare: () => ({ ...empty, bind: () => empty }) } }, {});
  assert.match(await response.text(), /<nav class="desk-primary[^]*?kind=study/);
  assert.equal(together, true);
});

test("a directory list reads visible results while the project catalog is loading", async (t) => {
  const { env, get } = directory(t);
  const db = env.VALLEY_DESK_DB;
  const prepare = db.prepare;
  const readingResults = Promise.withResolvers<void>();
  let catalogOverlapped = false;
  db.prepare = (sql) => {
    const statement = prepare(sql);
    if (sql.includes("FROM research_summary_kinds WHERE scope_field=?")) readingResults.resolve();
    if (sql !== projectRecordsSql) return statement;
    return { ...statement, async all() {
      const timeout = AbortSignal.timeout(500);
      catalogOverlapped = await Promise.race([
        readingResults.promise.then(() => true),
        new Promise<boolean>((resolve) => timeout.addEventListener("abort", () => resolve(false), { once: true })),
      ]);
      return statement.all();
    } };
  };
  assert.equal(await get("/api/directory/listings"), 200);
  assert.equal(catalogOverlapped, true);
});

test("the visible listings API does not build the project catalog's HTML facets", async (t) => {
  const { env } = directory(t);
  const catalog = { ...createDirectoryCatalog([]), publishedEntities: () => { throw new Error("Unexpected facets"); } };
  const origin = "https://example.org";
  const response = await servePublicDirectory(new Request(origin + "/api/directory/listings"), env.VALLEY_DESK_DB as never,
    origin, undefined, catalog, true);
  assert.equal(response.status, 200);
  const body = await response.json() as { listings: { record: { id: string } }[] };
  assert.ok(body.listings.some(({ record }) => record.id === paper.id));
});

test("directory facets retain the registry institution and exclude withdrawn software", () => {
  const catalog = createDirectoryCatalog(["Registry ID", "EXAMPLE University", "Ｅｘａｍｐｌｅ　Ｌａｂ", "Other Clinic"].map((institution, index) => ({
    id: String(index + 1), institution, name: institution, label: "Listed" as const,
    code: "https://github.com/example/toolkit-" + index, purpose: "Clinical care", topic: "Clinical care",
  })));
  const refs = [{ id: "registry-id", name: "Example University", aliases: ["Example Lab"], sites: [] }];
  assert.deepEqual([...optionsFor(catalog, new Set(), refs).institution.values()], ["Other Clinic", "Example University"]);
  assert.deepEqual([...optionsFor(catalog, new Set(["4"]), refs).institution.values()], ["Example University"]);
});

test("concurrent pages share the removal read only within their own revision", { timeout: 5000 }, async t => {
  const { env, get, calls, sqlite } = directory(t);
  const db = env.VALLEY_DESK_DB;
  const batch = db.batch;
  const blocked = Promise.withResolvers<void>(), entered = Promise.withResolvers<void>(), joined = Promise.withResolvers<void>();
  let openingCount = 0;
  let removalReads = 0;
  db.batch = async statements => {
    const result = await batch(statements);
    if (statements.some(s => /FROM research_institutions/.test(s.sql)) && ++openingCount === 8) joined.resolve();
    if (statements.some(s => sharedRemoval(s.sql)) && ++removalReads === 1) {
      entered.resolve();
      await blocked.promise;
    }
    return result;
  };
  const sharedRemoval = (sql: string) => /^SELECT github_id FROM public_directory_removals$/.test(sql);
  const requests = Array.from({ length: 8 }, (_, i) => get("/discover/works?page=" + (i + 1)));
  await entered.promise;
  try {
    // Eight distinct cache misses each check the revision. A newer revision
    // must not wait for, or consume, the blocked result.
    await joined.promise;
    assert.equal(removalReads, 1);
    sqlite.exec("INSERT INTO public_directory_removals(github_id) VALUES('77')");
    assert.equal(await get("/api/directory/projects/77"), 410);
    assert.equal(removalReads, 2);
  } finally { blocked.resolve(); }
  assert.deepEqual(await Promise.all(requests), Array(8).fill(200));
  assert.equal(await get("/api/directory/projects/77?check=1"), 410);
  assert.equal(removalReads, 2);
  assert.equal(calls.flat().filter(sql => revisionSql.test(sql)).length, 10);
  assert.equal(calls.flat().filter(sql => sql.startsWith("SELECT id,record FROM research_listings WHERE kind='project'")).length, 1);
});

test("a failed shared removal lookup closes every page and the next request tries again", async t => {
  const { env, get, calls, fail } = directory(t);
  const db = env.VALLEY_DESK_DB;
  const prior = db.batch;
  db.batch = async statements => {
    if (statements[0]?.sql.includes("public_directory_removals")) await new Promise(resolve => setTimeout(resolve, 30));
    return prior(statements);
  };
  fail.sql = /^SELECT github_id FROM public_directory_removals$/;
  const responses = await Promise.all(Array.from({ length: 8 }, (_, i) => get("/discover/works?page=" + (i + 1))));
  assert.deepEqual(responses, Array(8).fill(503));
  assert.equal(calls.flat().filter(sql => fail.sql!.test(sql)).length, 2, "one batch and one live fallback");
  fail.sql = undefined;
  assert.equal(await get("/discover/works?page=1"), 200);
});

test("overlapping details share only the project removals and retain their own visibility", async t => {
  const { sqlite, get, calls } = directory(t);
  sqlite.prepare("INSERT INTO study_removals(id) VALUES(?)").run(study.id);
  const paths = records.flatMap(({ api, unknown }) => [api, api.replace(/[^/]+$/, unknown)]);
  assert.deepEqual(await Promise.all(paths.map(path => get(path))), [200, 404, 410, 404, 200, 404]);
  assert.equal(calls.flat().filter(sql => sql === "SELECT github_id FROM public_directory_removals").length, 1);
  for (const { removals } of records)
    assert.equal(calls.flat().filter(sql => sql.includes(removals + " WHERE id=?")).length, 2);
});

test("study cards, lists, feeds and detail use public labels and distinguish site status from overall status", async t => {
  const { sqlite, render } = directory(t);
  for (const legacy of [false, true]) {
    const sites = [
      { facility: "Example Clinic", city: "Philadelphia", status: "COMPLETED" },
      { facility: "Example Person", city: "Betaville", status: "RECRUITING", kind: "person" },
      { facility: "Sponsor-held site", city: "Gammaville", status: null, kind: "placeholder" },
      { facility: "River Hospital", city: "Deltaville", status: "RECRUITING" },
    ].map(({kind, ...site}) => ({...study.sites[0], ...site, kind, ...(legacy ? { display_name:
      kind === "person" ? "Site not named" : kind === "placeholder" ? "Site name not published" : site.facility } : {})}));
    const row = {...study, status: "RECRUITING", sites, site_labels_version: 1, ...(legacy ? {} : {sites_total: 6})};
    sqlite.prepare("UPDATE research_listings SET record=? WHERE id=?").run(JSON.stringify(row), row.id);
    const read = async (path: string) => {
      const {status, body} = await render(path);
      assert.equal(status, 200, path);
      assert.doesNotMatch(body, /Example Person|Sponsor-held site/);
      return body;
    };
    const api = "/api/directory/studies";
    const detail = JSON.parse(await read(api + "/" + row.id)).study;
    assert.deepEqual(detail.sites.map((s: {facility: string}) => s.facility),
      ["Example Clinic", "Site not named", "Site name not published", "River Hospital"]);
    assert.equal(detail.status, "RECRUITING");
    assert.deepEqual(detail.sites.map((s: {status: string | null}) => s.status), ["COMPLETED", "RECRUITING", null, "RECRUITING"]);
    assert.equal(detail.checked, row.checked);
    assert.equal(detail.last_updated, row.last_updated);
    assert.deepEqual(JSON.parse(await read(api)).studies[0].sites, detail.sites);
    assert.deepEqual(JSON.parse(await read("/api/directory/listings?kind=study")).listings[0].record.sites, detail.sites);
    await read("/discover/updates.xml?kind=study");
    assert.match(await read("/discover/study/" + row.id), /Site status unavailable/);
    for (const city of ["Philadelphia", "Gammaville"]) {
      assert.equal(JSON.parse(await read(api + "?local_recruiting=1&site=" + city)).studies.length, 0);
    }
    const selected = JSON.parse(await read(api + "?site=Philadelphia&status=RECRUITING")).studies[0];
    assert.deepEqual(selected.sites, detail.sites);
    assert.deepEqual(selected.matching_sites, [detail.sites[0]]);
    const local = JSON.parse(await read("/api/directory/listings?kind=study&local_recruiting=1")).listings[0].record;
    assert.deepEqual(local.matching_sites, [detail.sites[1], detail.sites[3]]);
    for (const hidden of ["Person", "Sponsor-held"])
      assert.equal(JSON.parse(await read(api + "?site=" + hidden)).studies.length, 0);
    const cards = "/discover/works?kind=study&site=";
    assert.match(await read(cards + "Philadelphia"), /Example Clinic[^<]+Site status Completed/);
    assert.match(await read(cards + "Gammaville"), /Site name not published[^<]+Site status unavailable/);
    assert.match(await read(cards + "Betaville&local_recruiting=1"), /Site not named, Betaville/);
    assert.match(await read(cards + "Deltaville&local_recruiting=1"), /River Hospital, Deltaville/);
    assert.equal(sqlite.prepare("SELECT record FROM research_listings WHERE id=?").get(row.id)!.record, JSON.stringify(row));
  }
});

test("an overloaded opening batch stops physical reads and keeps removal checks closed", async t => {
  const { env, calls, render, sqlite } = directory(t);
  const logs: any[] = [];
  t.mock.method(console, "log", (line: unknown) => logs.push(line));
  t.mock.method(console, "error", (...args: unknown[]) => logs.push(args));
  const run = env.VALLEY_DESK_DB.batch;
  env.VALLEY_DESK_DB.batch = async list => {
    if (!list[0]!.sql.includes("public_directory_removals")) return run(list);
    calls.push(list.map(item => item.sql));
    throw Error("D1 DB is overloaded: Too many resources consumed. private-note");
  };
  const paper = records[0]!;
  assert.equal((await render(paper.path)).status, 503);
  assert.equal(calls.filter(group => group.length > 1).length, 1);
  assert.ok(calls.at(-1)![0]!.includes("public_directory_removals"));
  const receipt = logs.find(entry => entry.event === "directory_reads");
  assert.equal(receipt.status, 503);
  assert.equal(receipt.httpFailure, true);
  assert.equal(receipt.overloaded, true);
  assert.equal(receipt.calls, calls.length);
  assert.equal(receipt.submitted, calls.flat().length);
  assert.equal(receipt.queries, calls.flat().length - calls.at(-1)!.length);
  assert.equal(receipt.faults.overloaded_resources, 1);
  assert.doesNotMatch(JSON.stringify(logs), /private-note|pmid|SELECT |\/discover\//);
  env.VALLEY_DESK_DB.batch = run;
  sqlite.prepare("INSERT INTO publication_removals(id) VALUES(?)").run(paper.id);
  assert.equal((await render(paper.path)).status, 410);
});

test("study drawing mounts on the study landing only and both projections follow removals", async t => {
  const { sqlite, render } = directory(t);
  const route = "/api/directory/drawings/studies";
  sqlite.prepare("UPDATE research_listings SET record=? WHERE id=?").run(JSON.stringify({
    ...study, status:"RECRUITING", first_posted:"2001-08-31", conditions:["HIV infection"],
    sites:[{...study.sites[0], facility:"Example Person", kind:"person"}],
  }), study.id);
  const page = (await render("/discover/works?kind=study")).body;
  assert.ok(page.includes('data-drawing="studies"'), "study drawing was not mounted");
  assert.ok(page.includes("drawing-studies.js") && page.includes("drawing-studies.css"));
  assert.ok(!(await render("/discover/works?kind=study&county=philadelphia")).body.includes('data-drawing="studies"'));
  const read = async (suffix = "") => {
    const result = await render(route + suffix);
    assert.equal(result.status,200);
    assert.doesNotMatch(result.body,/Example Person/);
    return JSON.parse(result.body);
  };
  assert.equal((await read()).studies[0].sites[0].display_name,"Site not named");
  const cohort = await read("/cohorts");
  assert.deepEqual(cohort.dictionary, ["HIV infection"]);
  assert.deepEqual(cohort.studies, [[study.id,"2001-08-31",study.checked,[0],null]]);
  assert.equal((await render(route + "/other")).status,404);
  sqlite.prepare("INSERT INTO study_removals(id) VALUES(?)").run(study.id);
  for (const suffix of ["", "/cohorts"]) {
    const response = await render(route + suffix);
    assert.ok([200,404].includes(response.status));
    assert.doesNotMatch(response.body,/NCT00000001|HIV infection/);
  }
});

test("an old index cannot answer site-only queries until the matching labels and keywords are refreshed", async t => {
  const { sqlite, render } = directory(t);
  const sites = ["Dr. Lee Hiddenperson", "Research Facility", "CHOP"].map(facility => ({...study.sites[0], facility}));
  const update = sqlite.prepare("UPDATE research_listings SET record=?,keywords=? WHERE id=?");
  update.run(JSON.stringify({...study,sites,conditions:["Sleep apnea"]}), "Sleep apnea Dr. Lee Hiddenperson Research Facility CHOP", study.id);
  const ask = async (query: string) => {
    const result = await render("/api/directory/listings?" + query);
    assert.equal(result.status,200);
    return JSON.parse(result.body).listings.filter((l: {kind:string})=>l.kind === "study");
  };
  for (const q of ["Lee","Hiddenperson","Research+Facility","CHOP"]) {
    for (const suffix of ["", "&kind=study", "&kind=study&sort=name", "&kind=study&sort=original"])
      assert.deepEqual(await ask("q="+q+suffix),[]);
    assert.deepEqual(await ask("kind=study&site="+q),[]);
  }
  assert.equal((await ask("q=cardiac&kind=study")).length,1);
  assert.equal((await ask("kind=study&site=19104")).length,1);
  const detail = await render("/api/directory/studies/"+study.id);
  assert.doesNotMatch(detail.body,/Hiddenperson|Research Facility|CHOP/);
  const refreshed = sites.map((s,i)=>({...s, display_name:["Site not named","Site name not published","CHOP"][i]}));
  update.run(JSON.stringify({...study,sites:refreshed,site_labels_version:1}), "Cardiac disease Site not named Site name not published CHOP", study.id);
  for (const query of ["q=CHOP","kind=study&site=CHOP","kind=study&q=CHOP&site=19104"]) {
    const [hit] = await ask(query);
    assert.equal(hit.record.sites[2].facility,"CHOP");
    assert.ok(!("site_labels_version" in hit.record));
  }
  assert.deepEqual(await ask("q=Hiddenperson"),[]);
});

test("a masked study disappears from warm responses and search before the directory recount", async t => {
  const { sqlite, cached, entries } = directory(t);
  const site = { ...study.sites[0], facility: "Synthetic Withheldlabel" };
  const put = (label: string) => sqlite.prepare("UPDATE research_listings SET record=?, keywords=? WHERE id=?").run(
    JSON.stringify({ ...study, status: "RECRUITING", first_posted: "2001-08-31",
      site_labels_version: 1, sites: [{ ...site, display_name: label }] }), label, study.id);
  put(site.facility);
  sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
  const revision = () => sqlite.prepare("SELECT response_revision AS r FROM directory_project_revision").get()!.r;
  const before = revision();
  const paths = ["/discover/study/" + study.id, "/api/directory/studies/" + study.id,
    "/api/directory/studies", "/api/directory/drawings/studies",
    "/api/directory/studies?site=Withheldlabel", "/api/directory/studies?q=Withheldlabel"];
  for (const path of paths) {
    const response = await cached(path);
    assert.equal(response.status, 200, path);
    assert.match(await response.text(), /Withheldlabel/, path);
    const again = await cached(path);
    assert.equal(again.headers.get("x-directory-cache"), "hit", path);
    assert.match(await again.text(), /Withheldlabel/, path);
  }
  assert.ok(entries.size > 0);
  put("Site not named");
  for (const recount of [false, true]) {
    if (recount) sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
    for (const path of paths) {
      const response = await cached(path);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get("x-directory-cache"), "miss", path);
      const text = await response.text();
      if (path.includes("?")) assert.equal(JSON.parse(text).studies.length, 0);
      else {
        assert.doesNotMatch(text, /Withheldlabel/, path);
        assert.match(text, /Site not named/, path);
      }
    }
    assert.notEqual(revision(), before);
  }
});

test("extended study imports cannot use a raw site name until the loader certifies its public labels", async t => {
  const { sqlite, render } = directory(t);
  const update = sqlite.prepare("UPDATE research_listings SET record=?, keywords=? WHERE id=?");
  const sites = [
    { ...study.sites[0], facility: "Example Hiddenperson MD" },
    { ...study.sites[0], kind: "office", facility: "Example Hiddenoffice" },
    { ...study.sites[0], facility: "Example Clinic" },
  ];
  const record = { ...study, sites_total: 6, first_posted: "2001-10-01", status: "RECRUITING", sites };
  const search = async (key: string) => {
    const r = await render("/api/directory/studies?" + key);
    assert.equal(r.status, 200);
    return JSON.parse(r.body).studies.length;
  };
  const verify = async () => {
    for (const url of ["/api/directory/studies", "/api/directory/studies/" + study.id,
      "/discover/study/" + study.id, "/api/directory/drawings/studies"]) {
      const result = await render(url);
      assert.equal(result.status, 200);
      assert.doesNotMatch(result.body, /Hiddenperson|Hiddenoffice/);
      assert.match(result.body, /Site not named/);
    }
    for (const term of ["Hiddenperson", "Hiddenoffice"]) {
      for (const key of ["q", "site"]) assert.equal(await search(key + "=" + term), 0);
    }
    assert.equal(await search("site=19104"), 1);
  };
  update.run(JSON.stringify(record), "Example Hiddenperson MD Example Hiddenoffice Example Clinic", study.id);
  await verify();
  assert.equal(await search("site=Clinic"), 0);
  update.run(JSON.stringify({ ...record, sites: sites.map(site => ({ ...site, display_name: site.facility })) }),
    "Example Hiddenperson MD Example Hiddenoffice Example Clinic", study.id);
  await verify();
  assert.equal(await search("site=Clinic"), 0);
  update.run(JSON.stringify({ ...record, site_labels_version: 1,
    sites: sites.map((site, i) => i === 2 ? site : { ...site, display_name: "Site not named" }) }),
    "Site not named Site not named Example Clinic", study.id);
  await verify();
  assert.equal(await search("site=Clinic"), 1);
});
