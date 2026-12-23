import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import worker from "../worker.js";
import { projectRecordsSql } from "../src/ingest/public-directory-store";
import { noProjects } from "../src/ingest/public-directory-data";
import { renderDirectoryPage } from "../src/ingest/public-directory-page";
import { Script } from "node:vm";

const origin = "https://thevalleydesk.org";
const workerVersion = "bd85879c-a28e-4f7c-9ce1-0dfa872e3d9e";

test("returning to an earlier release opens its disclosures before focus and preserves the query", () => {
  const source = new Script(readFileSync("public/desk-actions.js", "utf8"));
  const events: string[] = [];
  const result = origin + "/discover/data?measure=diabetes&county=34007";
  const search = "/discover/search?q=Diabetes%20in%20Camden%20County";
  class Group {
    open = false;
    constructor(readonly parentElement?: Group) {}
    matches(selector: string) { return selector === "details:not([open])" && !this.open; }
  }
  const releases = new Group(), older = new Group(releases), unrelated = new Group();
  const institution = origin + "/discover/institution/fixture-institute";
  const affiliations = {
    hidden: true,
    previousElementSibling: {
      matches: (selector: string) => selector === "button.more-institutions",
      click() { affiliations.hidden = !affiliations.hidden; },
    },
  };
  class Link {
    constructor(readonly href: string, readonly parentElement: Group) {}
    // Chromium can return rectangles for links in a closed details element.
    getClientRects() { return [{}]; }
    closest(selector: string) {
      if (selector === ".other-institutions[hidden]" && this.href === institution && affiliations.hidden) return affiliations;
      return this.parentElement.matches(selector) ? this.parentElement : null;
    }
    focus() { assert.ok(releases.open && older.open); events.push("focus"); }
    scrollIntoView() { events.push("scroll"); }
  }
  const back = { href: "/discover/works" };
  const links = [new Link(result + "&year=2020", unrelated), new Link(result, older)];
  function visit(referrer: string, location: URL) {
    source.runInNewContext({
      URL, location, HTMLAnchorElement: Link,
      history: { replaceState(_state: unknown, _title: string, url: string) { events.push(url); } },
      document: {
        referrer,
        querySelectorAll(selector: string) { return selector === "a[data-results-back]" ? [back] : links; },
        createElement: () => ({ setAttribute() {} }), body: { append() {} },
        addEventListener() {}, documentElement: { classList: { add() {} } },
      },
    });
  }
  visit("https://example.org" + search, new URL(result));
  assert.equal(back.href, "/discover/works", "external referrals never become return links");
  visit(origin + search, new URL(result));
  assert.equal(back.href, search + "#desk-return");
  visit(result, new URL(back.href, origin));
  assert.deepEqual(events, ["focus", "scroll", search]);
  assert.equal(unrelated.open, false);
  assert.equal(affiliations.hidden, true);
  links.push(new Link(institution, older));
  events.length = 0;
  visit(institution, new URL(back.href, origin));
  assert.deepEqual(events, ["focus", "scroll", search]);
  assert.equal(affiliations.hidden, false);
});

test("new reader styles and scripts ship at versioned URLs with the current Worker", async () => {
  const env = {
    CF_VERSION_METADATA: { id: workerVersion },
    ASSETS: {
      async fetch(request: Request) {
        const path = new URL(request.url).pathname;
        assert.match(path, /^\/desk-[a-z]+\.(?:css|js)$/);
        return new Response(readFileSync("public" + path, "utf8"));
      },
    },
  };
  const files = [
    "desk-home.css", "desk-answers.css", "desk-hospitals.css", "desk-directory.css",
    "desk-profiles.css", "desk-records.css", "desk-actions.js", "desk-profiles.js",
  ];
  for (const file of files) {
    const request = new Request(origin + "/_directory-assets/" + workerVersion + "/" + file);
    const response = await worker.fetch(request, env);
    assert.equal(response.status, 200, file);
    assert.match(response.headers.get("cache-control") ?? "", /immutable/, file);
    const source = await response.text();
    assert.ok(source.trim(), file);
    assert.equal(source, readFileSync("public/" + file, "utf8"), file);
    if (file.endsWith(".js")) new Script(source, { filename: file });
  }
});

test("directory pages load the right enhancements once and keep interactive scripts deferred", () => {
  const prefix = "/_directory-assets/" + workerVersion + "/desk-";
  for (const [path, style] of [
    ["/discover/works?kind=publication", "directory"],
    ["/discover/publication/pmid%3A990000001", "records"],
    ["/discover/study/NCT00000001", "records"],
    ["/discover/dataset/doi%3A10.1234%2Fdata", "records"],
    ["/discover/county/camden", "profiles"],
    ["/discover/institution/fixture-institute", "profiles"],
    ["/discover/topic/clinical-care", "profiles"],
    ["/discover/new", "profiles"],
    ["/discover/connections", "profiles"],
  ]) {
    const html = renderDirectoryPage({
      kind: "research", title: "Fixture", summary: "Test", path, content: "<p>Example</p>",
      stylesheets: ["desk-home.css"], scripts: ["desk-actions.js"],
    }, noProjects, origin, "test", {}, workerVersion);
    for (const file of ["home.css", style + ".css", "actions.js"]) {
      assert.equal(html.split(prefix + file).length - 1, 1, path + " → " + file);
    }
    assert.equal(html.includes(prefix + "profiles.js"), path === "/discover/connections", path);
    assert.equal(html.includes(prefix + "records.css"), style === "records", path);
    for (const [tag] of html.matchAll(/<script\b[^>]*\/desk-[^>]*>/g)) {
      assert.match(tag, /\bdefer\b/, path);
    }
  }
});

class MemoryCache {
  entries = new Map<string, Response>();
  puts = 0;
  async match(request: Request) {
    const hit = this.entries.get(request.url);
    return hit?.clone();
  }
  async put(request: Request, response: Response) {
    assert.match(response.headers.get("cache-control") ?? "", /^public, max-age=\d+$/);
    assert.equal(response.headers.get("vary"), null);
    this.puts++;
    this.entries.set(request.url, response.clone());
  }
}

test("directory responses are cached per data version and stay correct after removals", async () => {
  const dir = mkdtempSync(join(process.cwd(), "node_modules", ".directory-cache-"));
  const sqlite = new DatabaseSync(":memory:");
  let queries = 0;
  let lastQuery = "";
  let catalogReads = 0;
  let failRanked = false;
  let fullTextQueries = 0;
  let failPreflight = false;
  let failRemovals = false;
  const batches: number[] = [];
  const env = {
    DIRECTORY_PUBLIC_ENABLED: "true",
    PUBLICATIONS_PUBLIC_ENABLED: "true",
    BUILD_SHA: "test-build",
    CF_VERSION_METADATA: { id: workerVersion },
    VALLEY_DESK_DB: {
      async batch(statements: { sql: string; all(): { results: unknown[] } }[]) {
        batches.push(statements.length);
        if (failPreflight && /^SELECT (github_id FROM public_directory_removals|id FROM publication_removals WHERE id=\?)$/.test(statements[0].sql)) throw new Error("Batch temporarily unavailable");
        return statements.map((statement) => statement.all());
      },
      prepare(sql: string) {
        const all = (...args: (number | string)[]) => {
          queries++;
          lastQuery = sql;
          if (sql.includes("research_search MATCH")) {
            fullTextQueries++;
            if (failRanked) throw Error("Search unavailable");
          }
          if (sql === projectRecordsSql) catalogReads++;
          if (failRemovals && sql === "SELECT github_id FROM public_directory_removals") throw new Error("Removals unavailable");
          return { results: sqlite.prepare(sql).all(...args) };
        };
        return { sql, all: () => all(), bind: (...args: (number | string)[]) => ({ sql, all: () => all(...args) }) };
      },
    },
  };
  const cache = new MemoryCache();
  const previous = (globalThis as { caches?: unknown }).caches;
  (globalThis as { caches?: unknown }).caches = { default: cache };
  const get = (path: string, init?: RequestInit) => worker.fetch(new Request(origin + path, init), env, {});
  try {
    sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0046_research_directory.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0047_clinical_studies.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0050_datasets.sql", "utf8"));
    const input = join(dir, "papers.jsonl"), refs = join(dir, "refs.json");
    writeFileSync(input, execFileSync("python3", ["ops/research-fixture.py", "--count", "30"], { maxBuffer: 1 << 26 }));
    writeFileSync(refs, execFileSync("python3", ["ops/research-fixture.py", "--institutions"]));
    sqlite.exec(execFileSync("python3", ["ops/load-research.py", "--publications", input, "--institutions", refs], { encoding: "utf8", maxBuffer: 1 << 26 }));
    sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));

    // A legacy schema requires a compatibility retry before the cached response is served.
    const first = await get("/discover/works?q=tissue");
    assert.equal(first.headers.get("x-directory-cache"), "miss");
    const firstHtml = await first.text();
    assert.ok(firstHtml.includes('/_directory-assets/' + workerVersion + '/directory.css'));
    assert.equal(cache.puts, 1);
    queries = 0;
    const second = await get("/discover/works?q=tissue");
    assert.equal(second.headers.get("x-directory-cache"), "hit");
    assert.equal(queries, 4, "a legacy hit checks compatibility and reads its data version");
    const secondHtml = await second.text();
    assert.equal(second.headers.get("cache-control"), "no-store", "visitors still get the original cache policy");

    // Each response carries its own nonce, in the CSP header and in the page.
    const nonceOf = (response: Response) => /'nonce-([^']+)'/.exec(response.headers.get("content-security-policy") ?? "")?.[1];
    const n1 = nonceOf(first), n2 = nonceOf(second);
    assert.ok(n1 && n2 && n1 !== n2);
    assert.ok(firstHtml.includes(`nonce="${n1}"`));
    assert.ok(secondHtml.includes(`nonce="${n2}"`) && !secondHtml.includes(n1));
    assert.equal(secondHtml.replaceAll(n2, "N"), firstHtml.replaceAll(n1, "N"));

    // A removal changes the version, so the next request renders without the removed record.
    const id = "doi:10.9999/fixture/4";
    const path = "/discover/publication/" + encodeURIComponent(id);
    assert.equal((await get(path)).status, 200);
    assert.equal((await get(path)).headers.get("x-directory-cache"), "hit");
    sqlite.prepare("INSERT INTO publication_removals(id) VALUES(?)").run(id);
    assert.equal((await get(path)).status, 410);
    const search = await get("/discover/works?q=tissue");
    assert.equal(search.headers.get("x-directory-cache"), "miss");
    assert.ok(!(await search.text()).includes(`/discover/publication/${encodeURIComponent(id)}"`));
    sqlite.prepare("INSERT INTO public_directory_removals(github_id) VALUES('474026')").run();
    assert.equal((await get("/discover/works?q=tissue")).headers.get("x-directory-cache"), "miss", "project removals change the version");

    // A data refresh changes the version too.
    await get("/discover/works?q=tissue");
    sqlite.exec("UPDATE research_summary_kinds SET n=n+1 WHERE scope_field='' AND kind='publication'");
    assert.equal((await get("/discover/works?q=tissue")).headers.get("x-directory-cache"), "miss");

    // Errors and HEAD requests are not cached; the fragment variant has its own entry.
    const before = cache.puts;
    assert.equal((await get("/discover/publication/doi%3A10.9999%2Fnope")).status, 404);
    await get("/discover/works?q=tissue", { method: "HEAD" });
    assert.equal(cache.puts, before);
    const fragment = await get("/discover/works?q=tissue", { headers: { "X-Valley-Desk-Fragment": "results" } });
    assert.equal(fragment.headers.get("x-directory-cache"), "miss");

    // Verify the migrated path using real listing upserts and no summary refresh between reads.
    for (const migration of [
      "0048_paper_repository_links", "0052_regional_data", "0053_directory_project_revision",
      "0054_research_original_date", "0055_regional_data_publisher_dates", "0056_regional_data_profiles",
      "0058_directory_response_revision",
    ]) {
      sqlite.exec(readFileSync("migrations/" + migration + ".sql", "utf8"));
    }
    const projectFile = join(dir, "project.json");
    const project = JSON.parse(readFileSync("src/content/public-directory-projects.json", "utf8"))
      .find((item: { id: string }) => item.id !== "474026");
    const loadProject = () => {
      writeFileSync(projectFile, JSON.stringify([project]));
      sqlite.exec(execFileSync("python3", ["ops/load-research.py", "--project-upserts", projectFile], { encoding: "utf8" }));
    };
    loadProject();
    catalogReads = 0;
    const projectPath = "/discover/work/" + project.id;
    assert.equal((await get(projectPath)).headers.get("x-directory-cache"), "miss");
    assert.equal((await get("/discover/works?q=a-new-query")).headers.get("x-directory-cache"), "miss");
    assert.equal(catalogReads, 1, "separate edge misses share the prepared project catalog");
    queries = 0;
    const migratedHit = await get(projectPath);
    assert.equal(migratedHit.headers.get("x-directory-cache"), "hit");
    assert.equal(queries, 1);
    assert.match(lastQuery, /^SELECT response_revision AS responseRevision, revision AS projectRevision\s+FROM directory_project_revision WHERE id=1$/);
    loadProject();
    assert.equal((await get(projectPath)).headers.get("x-directory-cache"), "hit", "an identical upsert keeps the revision");
    project.name = "Updated software title in a live import";
    loadProject();
    const edited = await get(projectPath);
    assert.equal(edited.headers.get("x-directory-cache"), "miss");
    assert.match(await edited.text(), /Updated software title in a live import/);
    assert.equal(catalogReads, 2);
    sqlite.prepare("INSERT INTO public_directory_removals(github_id) VALUES(?)").run(project.id);
    assert.equal((await get(projectPath)).status, 410);
    assert.equal(catalogReads, 2, "a removal invalidates the page and filters the reused catalog immediately");

    batches.length = 0;
    fullTextQueries = 0;
    const searchWithTimings = await get("/discover/works?q=tissue&sort=relevance");
    assert.deepEqual(batches, [1], "the removed project's page read the removals and visibility for this revision, so only institutions are left");
    assert.equal(searchWithTimings.status, 200);
    assert.equal(fullTextQueries, 1, "counts, results and facets share a single SQL statement");
    assert.match(searchWithTimings.headers.get("server-timing") ?? "", /preflight;dur=[\d.]+/);
    assert.match(searchWithTimings.headers.get("server-timing") ?? "", /catalog;dur=[\d.]+;desc="warm"/);
    const searchHit = await get("/discover/works?q=tissue&sort=relevance");
    assert.equal(searchHit.headers.get("x-directory-cache"), "hit");
    assert.equal(fullTextQueries, 1, "the cache hit avoids another search");
    const failedPath = "/discover/works?q=tissue&probe=failed-search";
    failRanked = true;
    assert.equal((await get(failedPath)).status, 503);
    failRanked = false;
    const recovered = await get(failedPath);
    assert.equal(recovered.status, 200);
    assert.equal(recovered.headers.get("x-directory-cache"), "miss", "a failed search cannot enter the cache");
    assert.doesNotMatch(searchHit.headers.get("server-timing") ?? "", /preflight|catalog/);
    batches.length = 0;
    const paperPath = "/discover/publication/pmid%3A990000001";
    const paper = await get(paperPath);
    assert.equal(paper.status, 200);
    assert.deepEqual(batches, [3, 3], "one trip for the paper, removal and revision, then links and versions");
    assert.doesNotMatch(paper.headers.get("server-timing") ?? "", /publication(_removal)?;dur/, "the paper needs no separate read");
    assert.match(paper.headers.get("server-timing") ?? "", /relationships;dur=[\d.]+/);
    assert.doesNotMatch(paper.headers.get("server-timing") ?? "", /nearby/);
    assert.match(await paper.text(), /href="\/discover\/institution\/fixture-institute\?kind=publication&amp;topic=medical-imaging&amp;sort=activity">Recent [^<]+ publications from [^<]+<\/a><\/p>/);
    assert.doesNotMatch(await (await get(paperPath)).text(), /<h2>Recent [^<]*publications from/, "no heading without a list");
    queries = 0;
    const cachedPaper = await get(paperPath);
    assert.equal(cachedPaper.headers.get("x-directory-cache"), "hit");
    assert.equal(cachedPaper.headers.has("x-directory-detail-version"), false);
    assert.equal(queries, 1, "a hit only checks the live revision");
    const entry = [...cache.entries].find(([url]) => url.endsWith(paperPath))![1];
    assert.ok(entry.headers.has("x-directory-detail-version"));
    entry.headers.delete("x-directory-detail-version");
    assert.equal((await get(paperPath)).headers.get("x-directory-cache"), "miss", "a stored page without a revision is ignored");
    const otherVersion = "a4ff9273-845b-409e-83d3-22889bfa29b0";
    const otherBuild = () => worker.fetch(new Request(origin + paperPath),
      { ...env, CF_VERSION_METADATA: { id: otherVersion } }, {});
    const changed = await otherBuild();
    assert.equal(changed.headers.get("x-directory-cache"), "miss");
    assert.ok((await changed.text()).includes("/_directory-assets/" + otherVersion + "/"));
    const otherHit = await otherBuild();
    assert.equal(otherHit.headers.get("x-directory-cache"), "hit");
    const otherHtml = await otherHit.text();
    assert.ok(otherHtml.includes(`nonce="${nonceOf(otherHit)}"`) && !otherHtml.includes(nonceOf(changed)!));
    assert.equal((await get(paperPath)).headers.get("x-directory-cache"), "miss", "a canary cannot serve the stable build's page or vice versa");
    sqlite.exec("INSERT INTO publication_removals(id) VALUES('pmid:990000001')");
    assert.equal((await get(paperPath)).status, 410);
    sqlite.exec("DELETE FROM publication_removals WHERE id='pmid:990000001'");
    const restoredPaper = await get(paperPath);
    assert.equal(restoredPaper.status, 200);
    assert.equal(restoredPaper.headers.get("x-directory-cache"), "miss");
    for (const unknown of ["pmid%3A1", "pmid%3A990000001/more", "%E0%A4%A", ""])
      assert.equal((await get("/discover/publication/" + unknown)).status, 404, unknown || "no id");

    sqlite.exec("UPDATE dataset_visibility SET enabled=1-enabled");
    assert.equal((await get(paperPath)).headers.get("x-directory-cache"), "miss");
    assert.equal((await get(paperPath)).headers.get("x-directory-cache"), "hit");
    sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
    assert.equal((await get(paperPath)).headers.get("x-directory-cache"), "miss");
    sqlite.exec("UPDATE research_summary_kinds SET first='new-import' WHERE scope_field='data' AND kind='directory'");
    assert.equal((await get(paperPath)).headers.get("x-directory-cache"), "miss", "a refresh preserves the summary triggers");

    sqlite.exec("UPDATE research_summary_kinds SET first='next-import' WHERE scope_field='data' AND kind='directory'");
    failPreflight = true;
    const retry = await get("/discover/works?q=tissue&sort=relevance&probe=retry");
    assert.equal(retry.status, 200);
    assert.match(retry.headers.get("server-timing") ?? "", /removals;dur=[\d.]+/);
    const alone = await get(paperPath + "?probe=retry");
    assert.equal(alone.status, 200, "a paper is read by itself when the first batch fails");
    assert.match(alone.headers.get("server-timing") ?? "", /publication_removal;dur=[\d.]+.*publication;dur=[\d.]+/);
    sqlite.exec("INSERT INTO publication_removals(id) VALUES('pmid:990000001')");
    assert.equal((await get(paperPath + "?probe=removed")).status, 410, "and its removal still applies");
    sqlite.exec("DELETE FROM publication_removals WHERE id='pmid:990000001'");
    failRemovals = true;
    assert.equal((await get("/discover/works?q=tissue&probe=removals")).status, 503);
    assert.equal((await get(paperPath + "?probe=removals")).status, 503);
    failRemovals = false;
    failPreflight = false;

    // Without a readable version the cache is skipped and the page still renders.
    sqlite.exec("DELETE FROM directory_project_revision");
    assert.equal((await get(paperPath)).headers.get("x-directory-cache"), null);
    const uncached = await get("/discover/works?q=tissue");
    assert.equal(uncached.status, 200);
    assert.equal(uncached.headers.get("x-directory-cache"), null);
  } finally {
    (globalThis as { caches?: unknown }).caches = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("directory assets are immutable only at URLs owned by the active Worker version", async () => {
  const bytes = "/* directory css */";
  const env = {
    CF_VERSION_METADATA: { id: workerVersion },
    ASSETS: {
      async fetch(request: Request) {
        assert.equal(new URL(request.url).pathname, "/directory.css");
        const unchanged = request.headers.get("if-none-match") === '"asset"';
        return new Response(unchanged || request.method === "HEAD" ? null : bytes, {
          status: unchanged ? 304 : 200,
          headers: { etag: '"asset"', "content-type": "text/css", "cache-control": "public, max-age=0, must-revalidate" },
        });
      },
    },
  };
  const get = (path: string, init?: RequestInit) => worker.fetch(new Request(origin + path, init), env, {});
  const versionedPath = "/_directory-assets/" + workerVersion + "/directory.css";
  const fresh = await get(versionedPath);
  assert.equal(await fresh.text(), bytes);
  assert.match(fresh.headers.get("cache-control") ?? "", /31536000, immutable/);
  assert.equal((await get(versionedPath, { headers: { "if-none-match": '"asset"' } })).status, 304);
  assert.equal(await (await get(versionedPath, { method: "HEAD" })).text(), "");
  const lagged = await get("/_directory-assets/00000000-0000-0000-0000-000000000000/directory.css");
  assert.equal(lagged.status, 307);
  assert.equal(lagged.headers.get("location"), "/directory.css");
  assert.equal(lagged.headers.get("cache-control"), "no-store");
  assert.match((await get("/directory.css")).headers.get("cache-control") ?? "", /must-revalidate/);
});
