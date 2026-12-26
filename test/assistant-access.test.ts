import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import worker from "../worker.js";
import { limits, toolDefinitions } from "../src/assistant/tools";
import { maxRequestBytes, serverInfo } from "../src/assistant/mcp";
import { serverCard, serverDescription } from "../src/assistant/access";
import { serverVersion } from "../src/assistant/version";

const origin = "https://thevalleydesk.org";
const modern = "2026-07-28";
const meta = { "io.modelcontextprotocol/protocolVersion": modern, "io.modelcontextprotocol/clientCapabilities": {} };
const removedProject = "474026";
const keptProject = "565526";
const projectFixture = "src/content/public-directory-projects.json";
const projectRecords: { added?: string | null; language?: string | null; license?: string | null }[] = JSON.parse(readFileSync(projectFixture, "utf8"));
const projectCount = projectRecords.length;

function directory(study?: object, detail = false) {
  const sqlite = new DatabaseSync(":memory:");
  const db = {
    prepare(sql: string) {
      const all = (...args: (number | string)[]) => ({ results: sqlite.prepare(sql).all(...args) });
      return { all: () => all(), bind: (...args: (number | string)[]) => ({ all: () => all(...args) }) };
    },
  };
  const env: Record<string, unknown> = {
    DIRECTORY_PUBLIC_ENABLED: "true",
    PUBLICATIONS_PUBLIC_ENABLED: "true",
    VALLEY_DESK_DB: db,
  };
  const dir = mkdtempSync(join(process.cwd(), "node_modules", ".assistant-test-"));
  const load = (...args: string[]) =>
    sqlite.exec(execFileSync("python3", ["ops/load-research.py", ...args], { encoding: "utf8", maxBuffer: 1 << 28 }));
  sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0046_research_directory.sql", "utf8"));
  const papers = join(dir, "papers.jsonl");
  const refs = join(dir, "refs.json");
  const fixture = execFileSync("python3", ["ops/research-fixture.py", "--count", "30"], { encoding: "utf8" });
  writeFileSync(papers, fixture);
  writeFileSync(refs, execFileSync("python3", ["ops/research-fixture.py", "--institutions"]));
  load("--publications", papers, "--institutions", refs, "--projects", projectFixture);
  if (study) {
    sqlite.exec(readFileSync("migrations/0047_clinical_studies.sql", "utf8"));
    if (detail) sqlite.exec(readFileSync("migrations/0063_study_details.sql", "utf8"));
    const studies = join(dir, "studies.jsonl");
    writeFileSync(studies, JSON.stringify(study) + "\n");
    load("--studies", studies);
  }
  const removePublication = (id: string) => {
    const file = join(dir, "removed.json");
    writeFileSync(file, JSON.stringify([id]));
    load("--removals", file);
  };
  const records = fixture.trim().split("\n").map((line) => JSON.parse(line));
  return { sqlite, env, records, removePublication, close: () => rmSync(dir, { recursive: true, force: true }) };
}

test("clinical studies honor staged visibility, show registry evidence and disappear on removal", async () => {
  const id = "NCT00000001";
  const source = "https://clinicaltrials.gov/study/" + id;
  const study = {
    id, title: "Example cardiac care study", type: "OBSERVATIONAL", status: "COMPLETED", phases: [],
    first_posted: "2026-01-05", last_updated: "2026-11-18", conditions: ["Cardiac disease"],
    sites: [{ facility: "Example clinic", city: "Philadelphia", state: "PA", zip: "19104",
              county: "Philadelphia", status: "ACTIVE_NOT_RECRUITING" }],
    institutions: [], counties: ["Philadelphia"], source, url: source, label: "Verified",
    connection: "ClinicalTrials.gov lists a study site in the Delaware Valley.",
    added: "2026-11-21", checked: "2026-11-21",
  };
  const { env, sqlite, close } = directory(study);
  try {
    const detail = "/discover/study/" + id;
    assert.equal((await get(env, detail)).status, 404);
    assert.match(await (await get(env, "/discover/works?kind=study")).text(), /No matching listings/);
    sqlite.exec("UPDATE study_visibility SET enabled=1");
    sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
    const html = await (await get(env, detail)).text();
    assert.match(html, /Example clinic.*Philadelphia County.*Site status Active not recruiting/);
    assert.match(html, /<p class="record-kind"><span class="kind">[\s\S]*?Observational study<\/span><\/p>/);
    assert.match(html, /<h1>Example cardiac care study<\/h1>\s*<dl class="study-registry"><div><dt>Overall registry status<\/dt><dd>Completed<\/dd>.*Registry updated.*2026-11-18.*Registry ID.*NCT00000001.*<\/dl>\s*<h2 class="sites-heading" id="local-sites">Delaware Valley sites<\/h2>/);
    assert.match(html, /confirm current local availability/);
    assert.match(html, /clinicaltrials\.gov\/study\/NCT00000001/);
    assert.equal((await (await get(env, "/api/directory/studies/" + id)).json()).study.id, id);
    assert.equal((await (await get(env, "/api/directory/studies?q=cardiac")).json()).total, 1);
    for (const path of ["/api/directory/studies?q=cardiac", "/api/directory/listings?kind=study&q=cardiac"]) {
      const read = async (query: string) => (await get(env, path + query)).json();
      assert.equal((await read("&status=completed&site=clinic&county=philadelphia")).total, 1);
      assert.equal((await read("&status=ACTIVE_NOT_RECRUITING")).total, 0, "site status does not set the overall registry status");
      assert.equal((await read("&site=Other")).total, 0);
      assert.deepEqual(await read("&mode=updated&partner=upenn"), await read(""), "page-only controls do not filter JSON");
    }
    assert.match(await (await get(env, "/discover/new?kind=study")).text(), /Example cardiac care study/);
    assert.match(await (await get(env, "/discover/updates.xml?kind=study")).text(), new RegExp(detail));
    assert.match(await (await get(env, "/sitemap.xml")).text(), /studies-1.xml/);
    assert.match(await (await get(env, "/discover/sitemap/studies-1.xml")).text(), new RegExp(detail));
    assert.equal((await call(env, "search", { kind: "study" })).structuredContent.results[0].id, id);
    assert.equal((await call(env, "fetch", { id: origin + detail })).structuredContent.metadata.connection_source, source);
    sqlite.prepare("INSERT INTO study_removals(id) VALUES(?)").run(id);
    sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
    assert.equal((await get(env, detail)).status, 410);
    assert.equal((await get(env, "/api/directory/studies/" + id)).status, 410);
    assert.doesNotMatch(await (await get(env, "/sitemap.xml")).text(), /studies-1.xml/);
    assert.equal((await call(env, "search", { kind: "study" })).structuredContent.results.length, 0);
  } finally {
    close();
  }
});

test("software filters apply only to project listings and preserve punctuation", async () => {
  const { env, close } = directory();
  try {
    const read = async (query: string) => (await get(env, "/api/directory/listings?" + query)).json();
    const expected = projectRecords.filter((record) => record.language === "Python" && record.license === "BSD-2-Clause");
    assert.ok(expected.length);
    const selected = await read("kind=project&language=python&license=BSD-2-Clause");
    assert.equal(selected.total, expected.length);
    assert.ok(selected.listings.every(({ record }: { record: { language: string; license: string } }) =>
      record.language === "Python" && record.license === "BSD-2-Clause"));
    assert.equal((await read("kind=project&language=C%2B%2B")).total, projectRecords.filter((record) => record.language === "C++").length);
    assert.deepEqual(await read("language=Python&license=MIT"), await read(""), "no implicit project scope");
    env.PUBLICATIONS_PUBLIC_ENABLED = "false";
    const fallback = await read("");
    assert.equal(fallback.total, projectCount);
    assert.deepEqual(await read("language=never&license=absent"), fallback, "the software-only JSON fallback still requires kind=project");
    assert.equal((await read("kind=project&language=Python&license=BSD-2-Clause")).total, expected.length);
    assert.equal((await read("kind=project&language=never&license=absent")).total, 0);
  } finally {
    close();
  }
});

type Rpc = { status: number; body: any; headers: Headers };
async function post(env: unknown, body: unknown, headers: Record<string, string> = {}): Promise<Rpc> {
  const response = await worker.fetch(
    new Request(origin + "/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    env,
    {},
  );
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
}
const rpc = (env: unknown, method: string, params: Record<string, unknown> = {}) =>
  post(
    env,
    { jsonrpc: "2.0", id: 7, method, params: { ...params, _meta: meta } },
    { "mcp-protocol-version": modern, "mcp-method": method, ...(params.name ? { "mcp-name": String(params.name) } : {}) },
  );
async function call(env: unknown, name: string, args: Record<string, unknown> = {}) {
  const { status, body } = await rpc(env, "tools/call", { name, arguments: args });
  assert.equal(status, 200);
  assert.equal(body.result.resultType, "complete");
  const result = body.result;
  if (!result.isError) assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return result as { isError: boolean; content: { text: string }[]; structuredContent: any };
}
const get = (env: unknown, path: string, method = "GET") => worker.fetch(new Request(origin + path, { method }), env, {});

test("protocol: stateless modern requests, legacy handshake and transport rules", async () => {
  const { env, close } = directory();
  try {
    const discover = await rpc(env, "server/discover");
    assert.equal(discover.status, 200);
    assert.deepEqual(discover.body.result.supportedVersions, [modern]);
    assert.equal(discover.body.result.resultType, "complete");
    assert.equal(discover.body.result._meta["io.modelcontextprotocol/serverInfo"].name, "the-valley-desk");
    assert.equal(discover.headers.get("cache-control"), "no-store");
    assert.equal(discover.headers.get("access-control-allow-origin"), "*");
    assert.equal(discover.headers.get("mcp-session-id"), null);

    const list = await rpc(env, "tools/list");
    assert.equal(list.body.result.cacheScope, "public");
    assert.equal(list.body.result.ttlMs, 0);
    assert.deepEqual(
      list.body.result.tools.map((tool: { name: string }) => tool.name),
      ["search", "fetch", "whats_new", "list_institutions", "list_topics_and_counties", "find_editions"],
    );
    for (const tool of list.body.result.tools) {
      assert.deepEqual(
        { ...tool.annotations, title: undefined },
        { title: undefined, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      );
      assert.deepEqual(tool._meta.securitySchemes, [{ type: "noauth" }]);
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.ok(tool.outputSchema && tool.description && tool.title);
      // No tool gathers one person's work.
      assert.doesNotMatch(Object.keys(tool.inputSchema.properties).join(" "), /author|person|owner|orcid/i);
    }

    // Legacy clients: initialize, initialized notification, then calls without sessions.
    const init = await post(env, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
    });
    assert.equal(init.body.result.protocolVersion, "2025-06-18");
    assert.equal(init.body.result.resultType, undefined);
    assert.equal(init.headers.get("mcp-session-id"), null);
    const future = await post(env, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2099-01-01" } });
    assert.equal(future.body.result.protocolVersion, "2025-11-25");
    const notified = await post(env, { jsonrpc: "2.0", method: "notifications/initialized" });
    assert.equal(notified.status, 202);
    assert.equal(notified.body, null);
    const legacyList = await post(env, { jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-protocol-version": "2025-06-18" });
    assert.equal(legacyList.body.result.tools.length, 6);
    assert.equal(legacyList.body.result.ttlMs, undefined);
    assert.deepEqual((await post(env, { jsonrpc: "2.0", id: 3, method: "ping" })).body.result, {});
    const legacyUnknown = await post(env, { jsonrpc: "2.0", id: 4, method: "prompts/list" });
    assert.deepEqual([legacyUnknown.status, legacyUnknown.body.error.code], [200, -32601]);

    // Modern validation.
    const unknown = await rpc(env, "prompts/list");
    assert.deepEqual([unknown.status, unknown.body.error.code], [404, -32601]);
    const mismatch = await post(
      env,
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search", arguments: {}, _meta: meta } },
      { "mcp-protocol-version": modern, "mcp-method": "tools/call", "mcp-name": "fetch" },
    );
    assert.deepEqual([mismatch.status, mismatch.body.error.code], [400, -32020]);
    const encoded = await post(
      env,
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search", arguments: {}, _meta: meta } },
      { "mcp-protocol-version": modern, "mcp-method": "tools/call", "mcp-name": "=?base64?" + btoa("search") + "?=" },
    );
    assert.equal(encoded.status, 200);
    const noHeader = await post(env, { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: meta } });
    assert.deepEqual([noHeader.status, noHeader.body.error.code], [400, -32020]);
    const noMeta = await post(env, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { "mcp-protocol-version": modern, "mcp-method": "tools/list" });
    assert.deepEqual([noMeta.status, noMeta.body.error.code], [400, -32602]);
    const old = await post(
      env,
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { ...meta, "io.modelcontextprotocol/protocolVersion": "1900-01-01" } } },
      { "mcp-protocol-version": "1900-01-01", "mcp-method": "tools/list" },
    );
    assert.deepEqual([old.status, old.body.error.code], [400, -32022]);
    assert.ok(old.body.error.data.supported.includes(modern));
    const unknownTool = await rpc(env, "tools/call", { name: "delete_everything", arguments: {} });
    assert.equal(unknownTool.body.error.code, -32602);

    // Transport rules.
    for (const method of ["GET", "DELETE", "PUT"]) {
      const response = await get(env, "/mcp", method);
      assert.equal(response.status, 405);
      assert.equal(response.headers.get("allow"), "POST, OPTIONS");
    }
    const preflight = await get(env, "/mcp", "OPTIONS");
    assert.equal(preflight.status, 204);
    assert.match(preflight.headers.get("access-control-allow-headers")!, /mcp-protocol-version/);
    assert.equal((await post(env, "{", {})).body.error.code, -32700);
    assert.equal((await post(env, [{ jsonrpc: "2.0", id: 1, method: "ping" }])).status, 400);
    assert.equal((await post(env, { jsonrpc: "2.0", id: 1, method: "ping" }, { origin: "not a url" })).status, 403);
    assert.equal((await post(env, { jsonrpc: "2.0", id: 1, method: "ping" }, { origin: "https://claude.ai" })).status, 200);
    assert.equal((await post(env, { jsonrpc: "2.0", id: 1, method: "ping" }, { "content-type": "text/plain" })).status, 415);
    assert.equal((await post(env, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { pad: "x".repeat(maxRequestBytes) } }))).status, 413);

    // Optional rate limiter binding.
    let allowed = true;
    const limited = { ...env, MCP_RATE_LIMITER: { limit: async () => ({ success: allowed }) } };
    assert.equal((await rpc(limited, "tools/call", { name: "search", arguments: {} })).status, 200);
    allowed = false;
    assert.equal((await rpc(limited, "tools/call", { name: "search", arguments: {} })).status, 429);
  } finally {
    close();
  }
});

test("tools: search, fetch, whats_new and the list tools return labelled public records", async () => {
  const { env, records, close } = directory();
  try {
    const all = (await call(env, "search")).structuredContent;
    assert.equal(all.page_size, 24);
    assert.equal(all.results.length, 24);
    assert.equal(all.total_records, projectCount + records.length);
    assert.equal(all.total_pages, Math.ceil((projectCount + records.length) / 24));
    for (const item of all.results) {
      assert.match(item.url, /^https:\/\/thevalleydesk\.org\/discover\/(work|publication)\//);
      assert.match(item.label, /^(Verified|Listed)$/);
      assert.deepEqual(Object.keys(item.dates).filter((key) => !["published", "pushed", "added"].includes(key)), []);
      assert.equal(item.authors, undefined);
      assert.equal(item.byline, undefined);
    }
    const papers = (await call(env, "search", { query: "imaging atlas", kind: "publication", county: "camden county", institution: "Fictional Estuary Research Institute", topic: "Medical imaging", label: "Verified", sort: "title" })).structuredContent;
    assert.ok(papers.results.length > 0);
    for (const item of papers.results) {
      assert.equal(item.kind, "publication");
      assert.equal(item.label, "Verified");
      assert.deepEqual(item.institutions, ["Fictional Estuary Research Institute"]);
      assert.deepEqual(item.counties, ["Camden"]);
      assert.ok(item.dates.published && item.dates.added && !item.dates.pushed);
    }
    assert.deepEqual(papers.results.map((item: { title: string }) => item.title), papers.results.map((item: { title: string }) => item.title).sort((a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" })));
    assert.match(papers.browse_url, /^https:\/\/thevalleydesk\.org\/discover\/works\?/);

    const projects = (await call(env, "search", { query: "gene ontology", kind: "project" })).structuredContent;
    const goatools = projects.results.find((item: { id: string }) => item.id === removedProject);
    assert.equal(goatools.title, "GOATOOLS");
    assert.equal(goatools.url, origin + "/discover/work/" + removedProject);
    assert.equal(goatools.label, "Verified");
    assert.ok(goatools.how_to_use.some((step: { command?: string }) => step.command === "git clone https://github.com/tanghaibao/goatools.git"));
    assert.deepEqual(goatools.dates, { pushed: "2026-11-02", added: "2026-11-18" });

    // Date ranges: published or pushed date, and date added.
    const october = (await call(env, "search", { kind: "publication", date_from: "2026-10", date_to: "2026-10" })).structuredContent;
    assert.ok(october.results.length > 0);
    assert.ok(october.results.every((item: any) => item.dates.published.startsWith("2026-10")));
    const year = (await call(env, "search", { kind: "publication", date_from: "2026", date_to: "2026", sort: "date" })).structuredContent;
    assert.equal(year.total_records, 30);
    const old = (await call(env, "search", { kind: "project", date_to: "2012", sort: "date" })).structuredContent;
    assert.ok(old.results.length > 0 && old.results.every((item: any) => item.dates.pushed < "2013"));
    assert.equal((await call(env, "search", { added_from: "2026-11-19", added_to: "2026-11-19" })).structuredContent.total_records, 30);
    assert.equal((await call(env, "search", { added_from: "2027" })).structuredContent.total_records, 0);

    const since = "2026-11-19";
    const fresh = (await call(env, "whats_new", { since })).structuredContent;
    const recentProjects = projectRecords.filter(({ added }) => added && added >= since).length;
    assert.equal(fresh.total_records, records.length + recentProjects);
    assert.ok(fresh.results.every((item: any) => item.dates.added >= since));
    assert.match(fresh.browse_url, /\/discover\/new\?added_from=2026-11-19$/);
    assert.equal((await call(env, "whats_new", { since: "2026-11-18", kind: "project", page: 2 })).structuredContent.page, 2);
    assert.match((await call(env, "whats_new", {})).content[0].text, /since is required/);
    assert.match((await call(env, "whats_new", { since: "2026-11" })).content[0].text, /YYYY-MM-DD/);

    const long = records[0];
    const paper = (await call(env, "fetch", { id: long.id })).structuredContent;
    assert.equal(paper.id, long.id);
    assert.equal(paper.title, "Imaging methods for tissue maps 0");
    assert.equal(paper.url, origin + "/discover/publication/" + encodeURIComponent(long.id));
    assert.equal(paper.metadata.kind, "publication");
    assert.equal(paper.metadata.label, "Verified");
    assert.deepEqual(paper.metadata.dates, { published: "2026-10", added: "2026-11-19" });
    assert.deepEqual(paper.metadata.projects, [origin + "/discover/work/617168725"]);
    assert.equal(paper.metadata.author_count, 400);
    assert.match(paper.text, /label: Verified/);
    assert.equal((await call(env, "fetch", { id: paper.url })).structuredContent.id, long.id);
    const many = (await call(env, "fetch", { id: records[4].id })).structuredContent;
    assert.equal(many.metadata.byline.length, limits.bylineNames);
    assert.equal(many.metadata.author_count, 400);
    const preprint = (await call(env, "fetch", { id: "arxiv:9901.00002" })).structuredContent;
    assert.equal(preprint.metadata.published_as, origin + "/discover/publication/pmid%3A990000001");
    const project = (await call(env, "fetch", { id: removedProject })).structuredContent;
    assert.equal(project.metadata.kind, "project");
    assert.equal(project.metadata.code, "https://github.com/tanghaibao/goatools");
    assert.deepEqual(project.metadata.how_to_use, goatools.how_to_use);
    assert.deepEqual(project.metadata.dates, { pushed: "2026-11-02", added: "2026-11-18" });
    assert.equal(project.metadata.owner, undefined);
    assert.equal((await call(env, "fetch", { id: origin + "/discover/work/" + removedProject })).structuredContent.id, removedProject);
    assert.match((await call(env, "fetch", { id: "doi:10.0000/absent" })).content[0].text, /No directory record/);
    assert.match((await call(env, "fetch", { id: "https://example.org/discover/work/1" })).content[0].text, /thevalleydesk\.org/);
    assert.match((await call(env, "fetch", {})).content[0].text, /id is required/);

    const { institutions } = (await call(env, "list_institutions")).structuredContent;
    const estuary = institutions.find((entry: { id: string }) => entry.id === "fixture-institute");
    assert.deepEqual(estuary, {
      id: "fixture-institute",
      name: "Fictional Estuary Research Institute",
      counties: ["Camden"],
      url: origin + "/discover/institution/fixture-institute",
      listings: 30,
    });
    assert.ok(institutions.find((entry: { name: string }) => entry.name === "Drexel University").listings > 0);
    const places = (await call(env, "list_topics_and_counties")).structuredContent;
    assert.equal(places.counties.length, 9);
    assert.deepEqual(places.counties.find((county: { name: string }) => county.name === "Camden").state, "NJ");
    assert.ok(places.counties.find((county: { name: string }) => county.name === "Camden").listings >= 15);
    const imaging = places.topics.find((topic: { name: string }) => topic.name === "Medical imaging");
    assert.equal(imaging.url, origin + "/discover/topic/medical-imaging");
    assert.ok(imaging.listings > 30);
  } finally {
    close();
  }
});

test("removed records never appear and unreadable removal state fails closed", async () => {
  const { sqlite, env, records, removePublication, close } = directory();
  const everything = async () => {
    const outputs = [];
    for (const [name, args] of [
      ["search", {}],
      ["search", { query: "gene ontology enrichment" }],
      ["search", { query: "imaging", kind: "publication" }],
      ["whats_new", { since: "2026-01-01" }],
      ["whats_new", { since: "2026-11-19" }],
      ["fetch", { id: removedProject }],
      ["fetch", { id: keptProject }],
      ["fetch", { id: records[0].id }],
      ["fetch", { id: "arxiv:9901.00002" }],
      ["list_institutions", {}],
      ["list_topics_and_counties", {}],
    ] as const) outputs.push(await call(env, name, args));
    return outputs;
  };
  try {
    const before = JSON.stringify(await everything());
    assert.ok(before.includes("GOATOOLS") && before.includes("Imaging methods for tissue maps 0"));
    const countBefore = (await call(env, "search", {})).structuredContent.total_records;

    sqlite.prepare("INSERT INTO public_directory_removals(github_id) VALUES(?)").run(removedProject);
    removePublication(records[0].id);
    removePublication("pmid:990000001");
    const after = await everything();
    const serialized = JSON.stringify(after);
    after.forEach((result, index) => {
      const output = JSON.stringify(result);
      const leak = /GOATOOLS|goatools|Imaging methods for tissue maps 0\b/.exec(output);
      assert.ok(!leak, `call ${index} leaked: ${leak && output.slice(Math.max(0, leak.index - 200), leak.index + 100)}`);
    });
    assert.ok(!serialized.includes(records[0].id));
    assert.ok(!serialized.includes("pmid%3A990000001"), "a removed version is not linked from its preprint");
    assert.equal((await call(env, "search", {})).structuredContent.total_records, countBefore - 3);
    for (const id of [removedProject, records[0].id, origin + "/discover/work/" + removedProject]) {
      const gone = await call(env, "fetch", { id });
      assert.equal(gone.isError, true);
      assert.equal(gone.structuredContent, undefined);
      assert.match(gone.content[0].text, /removed from the directory/);
    }
    assert.equal((await call(env, "fetch", { id: keptProject })).isError, false);

    // Fail closed: every tool refuses, with no record data, when either removal table is unreadable.
    // Keep the visibility view pointing at the original table names while they are missing.
    sqlite.exec("PRAGMA legacy_alter_table=ON");
    for (const table of ["publication_removals", "public_directory_removals"]) {
      sqlite.exec(`ALTER TABLE ${table} RENAME TO ${table}_lost`);
      for (const result of await everything()) {
        assert.equal(result.isError, true);
        assert.equal(result.structuredContent, undefined);
        assert.equal(result.content.length, 1);
        assert.match(result.content[0].text, /temporarily unavailable\. No records were returned/);
      }
      sqlite.exec(`ALTER TABLE ${table}_lost RENAME TO ${table}`);
      assert.equal((await call(env, "search", {})).isError, false);
    }
    const missing = { ...env, VALLEY_DESK_DB: undefined };
    for (const name of ["search", "list_institutions", "list_topics_and_counties"]) {
      assert.equal((await call(missing, name, {})).isError, true);
    }
    assert.equal((await call(missing, "fetch", { id: keptProject })).isError, true);
    const invalid = { ...env, VALLEY_DESK_DB: { prepare: () => ({ all: async () => ({ results: [{ github_id: 5 }] }) }) } };
    assert.match((await call(invalid, "search", {})).content[0].text, /temporarily unavailable/);
  } finally {
    close();
  }
});

test("caps on pages, inputs and response size", async () => {
  const { env, close } = directory();
  const saved = limits.resultBytes;
  try {
    const refused = async (name: string, args: Record<string, unknown>, pattern: RegExp) => {
      const result = await call(env, name, args);
      assert.equal(result.isError, true, JSON.stringify(args));
      assert.match(result.content[0].text, pattern);
    };
    await refused("search", { page: limits.maxPage + 1 }, /whole number from 1 to 1000/);
    await refused("search", { page: 0 }, /whole number/);
    await refused("search", { page: 1.5 }, /whole number/);
    await refused("search", { query: "x".repeat(limits.queryLength + 1) }, /at most 200 characters/);
    await refused("search", { institution: "x".repeat(limits.filterLength + 1) }, /at most 180/);
    await refused("search", { kind: "person" }, /must be one of: project, publication/);
    await refused("search", { county: "Kings" }, /must be one of: Bucks/);
    await refused("search", { sort: "stars" }, /must be one of/);
    await refused("search", { date_from: "last week" }, /YYYY, YYYY-MM or YYYY-MM-DD/);
    await refused("search", { date_to: "2026-13" }, /YYYY/);
    await refused("search", { author: "Invented Byline 1" }, /Unknown argument "author"/);
    await refused("search", { limit: 500 }, /Unknown argument "limit"/);
    await refused("search", { query: 12 }, /must be a string/);
    await refused("list_institutions", { q: "x" }, /Unknown argument/);
    assert.equal((await rpc(env, "tools/call", { name: "search", arguments: "imaging" })).body.result.isError, true);

    // Author names are not searchable.
    assert.equal((await call(env, "search", { query: "Invented Byline" })).structuredContent.total_records, 0);

    const last = (await call(env, "search", { page: limits.maxPage })).structuredContent;
    assert.equal(last.page, last.total_pages);
    assert.ok(last.results.length <= limits.pageSize);

    const full = await call(env, "search", {});
    assert.ok(new TextEncoder().encode(JSON.stringify(full.structuredContent)).length <= saved);
    assert.equal(full.structuredContent.truncated, undefined);
    limits.resultBytes = 3000;
    const small = await call(env, "search", {});
    assert.equal(small.isError, true);
    assert.match(small.content[0].text, /3000 bytes.*api\/directory\/listings/);
    const names: string[] = [];
    let offset = 0;
    do {
      const page = (await call(env, "list_institutions", { offset })).structuredContent;
      assert.ok(Buffer.byteLength(JSON.stringify(page)) <= limits.resultBytes);
      names.push(...page.institutions.map((item: { name: string }) => item.name));
      assert.ok(!page.next_offset || page.next_offset > offset);
      offset = page.next_offset;
    } while (offset);
    limits.resultBytes = saved;
    assert.deepEqual(names, (await call(env, "list_institutions")).structuredContent.institutions.map((item: { name: string }) => item.name));
  } finally {
    limits.resultBytes = saved;
    close();
  }
});

test("publications switched off: projects only, catalog counts, no silent date filter", async () => {
  const { sqlite, env, close } = directory();
  try {
    env.PUBLICATIONS_PUBLIC_ENABLED = "false";
    const all = (await call(env, "search", {})).structuredContent;
    assert.equal(all.total_records, projectCount);
    assert.ok(all.results.every((item: { kind: string }) => item.kind === "project"));
    assert.equal((await call(env, "search", { kind: "publication" })).structuredContent.total_records, 0);
    assert.equal((await call(env, "fetch", { id: "arxiv:9901.00002" })).isError, true);
    assert.match((await call(env, "search", { date_to: "2012" })).content[0].text, /Date filters are unavailable/);
    const { institutions } = (await call(env, "list_institutions")).structuredContent;
    assert.ok(!JSON.stringify(institutions).includes("Estuary"));
    assert.ok(institutions.find((entry: { name: string }) => entry.name === "Drexel University").listings > 0);
    const places = (await call(env, "list_topics_and_counties")).structuredContent;
    assert.equal(places.counties.length, 9);
    const imaging = places.topics.find((topic: { name: string }) => topic.name === "Medical imaging").listings;
    sqlite.prepare("INSERT INTO public_directory_removals(github_id) VALUES(?)").run("1655476");
    assert.equal((await call(env, "list_topics_and_counties")).structuredContent.topics.find((topic: { name: string }) => topic.name === "Medical imaging").listings, imaging - 1);
    assert.equal((await call(env, "fetch", { id: "1655476" })).isError, true);
  } finally {
    close();
  }
});

test("Connect links the checked Sheets download to the same dated Philadelphia estimate", async () => {
  const { env, close } = directory();
  try {
    const page = await (await get(env, "/discover/connect")).text();
    assert.match(page, /href="#sheets">Google Sheets/);
    const section = page.match(/<section id="sheets">([\s\S]*?)<\/section>/)?.[1];
    assert.ok(section);
    assert.match(section, /does not refresh/);
    assert.match(section, /File → Import → Upload[\s\S]+Create new spreadsheet[\s\S]+Import data/);
    assert.match(section, /Sleep[\s\S]+E9[\s\S]+42\.7%[\s\S]+2022 survey/);
    assert.match(section, /F9.*G9.*95% confidence interval.*38\.6% to 46\.6%.*H9.*CDC row.*I9.*release record/);
    assert.match(section, /13,582 cells and 762 link targets/);
    assert.doesNotMatch(section, /<script|<iframe|docs\.google|drive\.google/);
    const paths = [...section.matchAll(/href="([^"]+)"/g)].map(m => m[1]!.replaceAll("&amp;", "&"));
    const workbook = "/data-answers/county-coverage/2025/places.xlsx";
    const lookup = "/discover/data/answers/county-coverage/2025?indicator=SLEEP&form=AgeAdjPrv&county=42101#estimate";
    assert.deepEqual(paths, [workbook, lookup]);
    const ASSETS = { fetch: (req: Request) => {
      assert.equal(req.url, origin + workbook);
      return new Response(readFileSync("public" + workbook));
    } };
    const file = await get({ ...env, ASSETS }, workbook);
    assert.equal(file.status, 200);
    assert.match(file.headers.get("content-type")!, /spreadsheetml\.sheet/);
    assert.equal(createHash("sha256").update(new Uint8Array(await file.arrayBuffer())).digest("hex"),
      "1bdfa67a0c71ffab1c28f276664dc857c7264a1e42f4fa017905ae01cb55ff17", "the workbook checked in Google Sheets");
    const answer = await get(env, lookup);
    assert.equal(answer.status, 200);
    assert.match(await answer.text(), /id="estimate"[\s\S]+Philadelphia, PA<\/h3>\s*<p>Age-adjusted · 2022 survey · County FIPS 42101<\/p>\s*<p class="answer-value"><strong>42\.7%/);
  } finally {
    close();
  }
});

test("discovery: connect page, server card, llms.txt, sitemap, methodology and domain verification", async () => {
  const { env, close } = directory();
  try {
    const page = await get(env, "/discover/connect");
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy")!, /script-src 'self'/);
    const html = await page.text();
    assert.match(html, /<link rel="canonical" href="https:\/\/thevalleydesk\.org\/discover\/connect">/);
    assert.match(html, /claude mcp add --transport http valley-desk https:\/\/thevalleydesk\.org\/mcp/);
    for (const tool of toolDefinitions) assert.ok(html.includes(`<code>${tool.name}</code>`));
    for (const catalog of ["answers", "graphics"]) assert.ok(html.includes(`href="/api/data/v1/${catalog}"`));
    assert.match(html, /id="privacy"/);
    assert.match(html, /data-copy-text="https:\/\/thevalleydesk\.org\/mcp">Copy address<\/button>/);
    assert.match(html, /href="#claude"[\s\S]+href="#chatgpt"[\s\S]+href="#other"/);
    assert.match(html, /href="\/discover\/works\?q=diabetes&amp;county=camden"/);
    assert.match(html, /<details class="desk-protocol"><summary>Protocol details<\/summary>/);
    assert.doesNotMatch(html.replace(/<script src="\/[a-z-]+\.js"( defer)?><\/script>/g, "").replace(/<script id="directory-schema"[^]*?<\/script>/, ""), /<script/);
    assert.equal((await get(env, "/discover/connect/")).status, 200);
    assert.equal(await (await get(env, "/discover/connect", "HEAD")).text(), "");
    assert.equal((await get(env, "/discover/connect", "POST")).status, 405);

    const card = await get(env, "/mcp/server-card");
    assert.equal(card.headers.get("content-type"), "application/mcp-server-card+json");
    assert.equal(card.headers.get("cache-control"), "public, max-age=3600");
    const cardBody = await card.json();
    assert.deepEqual(cardBody.remotes[0], { type: "streamable-http", url: origin + "/mcp", supportedProtocolVersions: [modern, "2025-11-25", "2025-06-18", "2025-03-26"] });
    assert.ok(cardBody.description.length <= 100);

    const llms = await (await get(env, "/llms.txt")).text();
    assert.match(llms, /\[MCP server\]\(https:\/\/thevalleydesk\.org\/mcp\)/);
    assert.match(llms, /https:\/\/thevalleydesk\.org\/discover\/connect/);
    assert.match(await (await get(env, "/discover/sitemap/directory.xml")).text(), /<loc>https:\/\/thevalleydesk\.org\/discover\/connect<\/loc>/);
    assert.match(await (await get(env, "/discover/methodology")).text(), /href="\/discover\/connect"/);
    assert.match(await (await get(env, "/discover/works")).text(), /<script src="\/webmcp\.js" defer><\/script>/);

    const terms = await get(env, "/discover/terms");
    assert.equal(terms.status, 200);
    assert.match(await terms.text(), /<h1>Terms of use<\/h1>/);
    assert.equal((await get(env, "/.well-known/openai-apps-challenge")).status, 404);
    const verified = await get({ ...env, OPENAI_APPS_CHALLENGE: " token-From_portal.123 " }, "/.well-known/openai-apps-challenge");
    assert.equal(verified.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(await verified.text(), "token-From_portal.123");
    assert.equal((await get({ ...env, OPENAI_APPS_CHALLENGE: "<script>" }, "/.well-known/openai-apps-challenge")).status, 404);
  } finally {
    close();
  }
});

test("WebMCP script registers the server's tools and is inert without the API", async () => {
  const { env, close } = directory();
  const source = readFileSync("public/webmcp.js", "utf8");
  try {
    assert.doesNotMatch(source, /https?:\/\/(?!thevalleydesk)/, "first-party only");
    let fetched = 0;
    const fetchWorker = (path: string, init: RequestInit) => {
      fetched += 1;
      return worker.fetch(new Request(origin + path, init), env, {});
    };
    vm.runInNewContext(source, { document: {}, navigator: {}, fetch: fetchWorker });
    assert.equal(fetched, 0);

    const registered: any[] = [];
    const done = new Promise<void>((resolve) => {
      const modelContext = {
        registerTool: async (tool: any) => {
          registered.push(tool);
          if (registered.length === toolDefinitions.length) resolve();
        },
      };
      vm.runInNewContext(source, { document: { modelContext }, navigator: {}, fetch: fetchWorker });
    });
    await done;
    assert.deepEqual(registered.map((tool) => tool.name), toolDefinitions.map((tool) => tool.name));
    for (const tool of registered) {
      assert.match(tool.name, /^[A-Za-z0-9_.-]{1,128}$/);
      assert.ok(tool.description && tool.inputSchema.type === "object");
      assert.equal(tool.outputSchema?.type, "object", tool.name + " registers its output schema");
      assert.equal(tool.annotations.readOnlyHint, true);
      assert.equal(tool.annotations.untrustedContentHint, true);
    }
    const editions = registered.find((tool) => tool.name === "find_editions");
    const answer = await editions.execute({ id: "county-coverage", edition: "2025" }, {});
    assert.equal(answer.total, 1);
    assert.equal(answer.results[0].url, origin + "/discover/data/answers/county-coverage/2025");
    assert.equal(answer.results[0].source.url, "https://data.cdc.gov/d/swc5-untb");
    const search = registered.find((tool) => tool.name === "search");
    const output = await search.execute({ query: "GOATOOLS", kind: "project" }, { signal: new AbortController().signal });
    assert.equal(output.results[0].url, origin + "/discover/work/" + removedProject);
    await assert.rejects(registered.find((tool) => tool.name === "fetch").execute({ id: "doi:10.0000/absent" }, {}), /No directory record/);
  } finally {
    close();
  }
});

test("regional-data MCP discovery and input validation follow its visibility gate", async () => {
  const { env, sqlite, close } = directory();
  try {
    sqlite.exec("CREATE TABLE regional_data_visibility (id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL); INSERT INTO regional_data_visibility VALUES (1,0)");
    const searchDefinition = async () => (await rpc(env, "tools/list")).body.result.tools.find((t: {name: string}) => t.name === "search");
    assert.ok(!(await searchDefinition()).inputSchema.properties.kind.enum.includes("regional-data"));
    assert.equal((await call(env, "search", { kind: "regional-data" })).isError, true);
    sqlite.exec("UPDATE regional_data_visibility SET enabled=1");
    const enabled = await searchDefinition();
    assert.ok(enabled.inputSchema.properties.kind.enum.includes("regional-data"));
    assert.ok(enabled.outputSchema.properties.results.items.oneOf[1].properties.kind.const === "regional-data");
    assert.match(enabled.description, /regional data resources/);
    assert.match(enabled.description, /geographic coverage/);
    sqlite.exec("DROP TABLE regional_data_visibility");
    assert.ok(!(await searchDefinition()).inputSchema.properties.kind.enum.includes("regional-data"));
  } finally { close(); }
});

test("regional discovery metadata distinguishes the resource page and API", async () => {
  const { regionalDataLlms, regionalDataSchema } = await import("../src/ingest/regional-data-surfaces");
  const record = {
    id: "regional:example", title: "Example", summary: "Public data", publisher: "Agency", portal: "Portal",
    url: "https://example.org/query", topic: "Health", counties: ["Philadelphia"], granularity: "County",
    time_span: "2020/2025", update_cadence: "Annual", access: "open" as const, license: null,
    formats: ["CSV"], api: null, how_to_use: { step: "Query", url: "https://example.org/help", caveats: [], citation: "Cite agency" },
    added: "2026-11-01", checked: "2026-11-02",
  };
  const schema = regionalDataSchema(record, origin);
  assert.equal(schema.sameAs, record.url);
  assert.equal(schema.distribution, undefined);
  assert.equal(schema.spatialCoverage[0].address?.addressRegion, "PA");
  // Readers and search engines see source dates only, never the directory's added date.
  assert.ok(!schema.additionalProperty.some((p: { name: string }) => p.name === "directory added"));
  assert.ok(schema.additionalProperty.some((p) => p.name === "formats"));
  assert.equal(regionalDataSchema({ ...record, api: { url: "https://example.org/api", type: "JSON" } }, origin).distribution?.[0].contentUrl, "https://example.org/api");
  assert.match(regionalDataLlms(origin), /\/discover\/datasets\?kind=regional-data/);
  assert.match(regionalDataLlms(origin), /\/api\/directory\/regional-data/);
});

test("regional facets reflect visibility and removals without cached contributions", async () => {
  const { env, sqlite, close } = directory();
  try {
    sqlite.exec(readFileSync("migrations/0047_clinical_studies.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0050_datasets.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0052_regional_data.sql", "utf8"));
    const add = sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
    for (const id of ["regional:facet-test", "regional:facet-test-other"])
      add.run(
        id, "regional-data", "Facet test", "2026-11-01", "2026-11-01", "Unique topic", id, "", JSON.stringify({ topic: "Unique topic" }),
        JSON.stringify({ topic: ["unique-topic"], county: ["philadelphia"] }),
      );
    const topics = async () => (await call(env, "list_topics_and_counties")).structuredContent;
    sqlite.exec("UPDATE regional_data_visibility SET enabled=1");
    assert.equal((await topics()).topics.find((t: {name: string}) => t.name === "Unique topic").listings, 2);
    sqlite.exec("UPDATE regional_data_visibility SET enabled=0");
    assert.equal((await topics()).topics.some((t: {name: string}) => t.name === "Unique topic"), false);
    env.PUBLICATIONS_PUBLIC_ENABLED = "false";
    sqlite.exec("UPDATE regional_data_visibility SET enabled=1");
    assert.equal((await topics()).topics.find((t: {name: string}) => t.name === "Unique topic").listings, 2);
    env.PUBLICATIONS_PUBLIC_ENABLED = "true";
    sqlite.exec("DELETE FROM research_listings WHERE kind='publication'");
    assert.equal((await topics()).topics.find((t: {name: string}) => t.name === "Unique topic").listings, 2);
    sqlite.exec("INSERT INTO regional_data_removals(id) VALUES('regional:facet-test')");
    assert.equal((await topics()).topics.find((t: {name: string}) => t.name === "Unique topic").listings, 1);
    sqlite.exec("INSERT INTO regional_data_removals(id) VALUES('regional:facet-test-other')");
    assert.equal((await topics()).topics.some((t: {name: string}) => t.name === "Unique topic"), false);
    env.PUBLICATIONS_PUBLIC_ENABLED = "true";
    assert.equal((await topics()).topics.some((t: {name: string}) => t.name === "Unique topic"), false);
  } finally { close(); }
});

test("search date filters cover regional data by the publisher's last update", async () => {
  const { env, sqlite, close } = directory();
  try {
    for (const m of ["0047_clinical_studies", "0048_paper_repository_links", "0050_datasets", "0052_regional_data", "0054_research_original_date", "0055_regional_data_publisher_dates"]) {
      sqlite.exec(readFileSync(`migrations/${m}.sql`, "utf8"));
    }
    const summary = "County counts of public health measures, updated by the publisher. ".repeat(8).trim();
    const add = (id: string, updated?: string) => {
      if (updated) {
        sqlite.prepare("INSERT INTO regional_data_checks(id,attempted,checked,publisher_updated) VALUES(?,?,?,?)").run(id, "2026-11-30", "2026-11-30", updated);
      }
      const record = {
        id, title: "Regional " + id.slice(9), summary, publisher: "Example agency", portal: "Example portal", url: "https://example.org/" + id.slice(9),
        topic: "public-health", counties: ["Philadelphia"], granularity: id === "regional:old" ? "County" : null,
        time_span: id === "regional:old" ? "2010/2020" : null, update_cadence: null, access: "open", license: null,
        formats: null, api: null, how_to_use: { step: "Download the table", url: "https://example.org/help", caveats: [], citation: "Cite the agency" },
        added: "2026-11-01", checked: "2026-11-30",
      };
      sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)").run(
        id, "regional-data", record.title, record.added, "", record.topic, id, "county public health measures", JSON.stringify(record),
        JSON.stringify({ county: ["philadelphia"], topic: ["public-health"], access: ["open"] }),
      );
    };
    add("regional:recent", "2026-12-01");
    add("regional:old", "2025-03-15");
    add("regional:undated");
    sqlite.exec("UPDATE regional_data_visibility SET enabled=1");
    sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
    for (const path of ["/api/directory/regional-data?sort=name", "/api/directory/listings?kind=regional-data&sort=name"]) {
      const read = async (query: string) => (await get(env, path + query)).json();
      const selected = await read("&publisher=Example+agency&granularity=county&time_span=2010%2F2020");
      assert.equal(selected.total, 1);
      assert.equal(selected.regional_data?.[0]?.id ?? selected.listings?.[0]?.record.id, "regional:old");
      for (const field of ["publisher", "granularity", "time_span"]) assert.equal((await read("&" + field + "=absent")).total, 0);
    }
    const ids = async (args: Record<string, unknown>) => {
      const result = await call(env, "search", args);
      assert.equal(result.isError, false, result.content[0].text);
      return result.structuredContent.results.map((r: { id: string }) => r.id);
    };
    assert.deepEqual(await ids({ kind: "regional-data", date_from: "2026-06" }), ["regional:recent"]);
    assert.deepEqual(await ids({ kind: "regional-data", date_to: "2025" }), ["regional:old"]);
    assert.deepEqual(await ids({ kind: "regional-data", date_from: "2025", date_to: "2026", sort: "date" }), ["regional:recent", "regional:old"]);
    // Mixed kinds: regional records sit beside publications and are checked by their own source date.
    const mixed = (await call(env, "search", { date_from: "2025", sort: "date" })).structuredContent;
    const regional = mixed.results.find((r: { id: string }) => r.id === "regional:recent");
    assert.ok(regional, "the newest source date leads");
    assert.ok(mixed.results.some((r: { kind: string }) => r.kind !== "regional-data"), JSON.stringify(mixed.results.map((r: { kind: string }) => r.kind)));
    assert.deepEqual(regional.dates, { publisher_updated: "2026-12-01", added: "2026-11-01", checked: "2026-11-30" });
    // Regional items are trimmed like the other kinds: clipped summaries, no empty fields.
    assert.ok(regional.summary.length <= 300 && regional.summary.length < summary.length);
    assert.ok(regional.summary.endsWith("…"));
    for (const key of ["granularity", "license", "formats", "api", "papers"]) assert.ok(!(key in regional), key);
    const definition = (await rpc(env, "tools/list")).body.result.tools.find((t: { name: string }) => t.name === "search");
    for (const key of definition.outputSchema.properties.results.items.oneOf[1].required) assert.ok(key in regional, key);
    assert.match(definition.inputSchema.properties.date_from.description, /regional data publisher's last update/);
    assert.match(definition.inputSchema.properties.sort.description, /date \(recommended\)/);
    assert.match(definition.inputSchema.properties.added_from.description, /date the record was added to the directory, not a source date/);
    // fetch still returns the full record, including fields the search item omits.
    const fetched = (await call(env, "fetch", { id: "regional:recent" })).structuredContent;
    assert.equal(fetched.metadata.summary, summary);
    assert.equal(fetched.metadata.granularity, null);
  } finally {
    close();
  }
});

test("descriptions cover research datasets and regional data and label the date added", async () => {
  const { env, sqlite, close } = directory();
  try {
    const discover = async () => (await rpc(env, "server/discover")).body.result.instructions as string;
    assert.match(await discover(), /research datasets/);
    assert.doesNotMatch(await discover(), /regional public data/);
    sqlite.exec("CREATE TABLE regional_data_visibility (id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL); INSERT INTO regional_data_visibility VALUES (1,1)");
    const instructions = await discover();
    assert.match(instructions, /research datasets\) and regional public data/);
    assert.match(instructions, /publisher_updated/);
    assert.match(instructions, /added is only the date a record entered the directory/);
    const tools = (await rpc(env, "tools/list")).body.result.tools as { name: string; description: string; inputSchema: any }[];
    for (const tool of tools) assert.match(tool.description, /regional data/, tool.name);
    const whatsNew = tools.find((tool) => tool.name === "whats_new")!;
    assert.match(whatsNew.inputSchema.properties.since.description, /date added to the directory/);
    assert.match(whatsNew.description, /sort=date/);
    for (const tool of toolDefinitions.filter((t) => ["search", "fetch"].includes(t.name))) assert.match(tool.description, /research dataset/);
  } finally {
    close();
  }
});

test("one server version and description across MCP, the server card, the registry entry and WebMCP", () => {
  const registry = JSON.parse(readFileSync("ops/mcp-registry/server.json", "utf8"));
  assert.equal(serverVersion, "1.1.0");
  assert.equal(serverInfo.version, serverVersion);
  assert.equal(registry.version, serverVersion);
  assert.equal(serverCard(origin).version, serverVersion);
  assert.ok(readFileSync("public/webmcp.js", "utf8").includes(`{ name: "valley-desk-webmcp", version: "${serverVersion}" }`));
  assert.equal(registry.description, serverDescription);
  assert.equal(serverCard(origin).description, serverDescription);
  assert.ok(serverDescription.length <= 100);
  assert.match(serverDescription, /regional public data/);
  assert.doesNotMatch(readFileSync("ops/mcp-registry/README.md", "utf8"), /never published|Nothing has been published/i);
});

test("connect and terms pages load the versioned WebMCP script and document the JSON API", async () => {
  const { env, close } = directory();
  const id = "0123abcd-4567-89ab-cdef-0123456789ab";
  try {
    for (const path of ["/discover/connect", "/discover/terms"]) {
      const page = await (await get({ ...env, CF_VERSION_METADATA: { id } }, path)).text();
      assert.match(page, new RegExp(`<script src="/_directory-assets/${id}/webmcp\\.js" defer></script>`), path);
    }
    const html = await (await get(env, "/discover/connect")).text();
    assert.match(html, /<section id="rest">/);
    for (const name of ["q", "kind", "institution", "topic", "county", "label", "access", "datatype", "repository",
      "language", "license", "status", "site", "publisher", "granularity", "time_span", "date_from", "date_to", "added_from", "added_to", "sort", "page"]) {
      assert.ok(html.includes(`<dt><code>${name}</code></dt>`), name);
    }
    for (const route of ["/api/directory/listings", "/api/directory/regional-data/{id}"]) assert.ok(html.includes(`<code>GET ${route}</code>`), route);
    assert.match(html, /Access-Control-Allow-Origin: \*/);
    assert.match(html, /href="\/api\/openapi\.json"/);
    assert.match(html, /href="\/llms\.txt"/);
    assert.match(html, /returns 24 records a page\. The page size is fixed/);
    assert.match(html, /href="\/api\/data\/v1">Data Commons index/);
    assert.match(html, /filing index requires a same-origin browser request/);
    assert.match(html, /2,000 matching records.*sort=activity/);
    assert.match(html, /MCP sends search words in the request body.*GET request.*URL/);
    const report = html.match(/id="hospital-report"[\s\S]*?href="(\/api\/data\/v1\/observations\?[^"]+)"/);
    assert.ok(report);
    const filters = JSON.parse(new URL(report[1], origin).searchParams.get("filters")!);
    assert.deepEqual(filters, { op: "and", content: [
      { op: "in", content: { field: "dataset_id", value: ["regional:cms-hospital-cost-report-2024", "regional:cms-hospital-cost-report-history"] } },
      { op: "in", content: { field: "other", value: ["824835", "report 824835"] } },
      { op: "=", content: { field: "geo_id", value: "facility:390111" } },
      { op: "=", content: { field: "period", value: "2024-07-01/2025-06-30" } },
    ] });
  } finally {
    close();
  }
});

test("the directory JSON API allows any origin and answers preflight", async () => {
  const { env, close } = directory();
  try {
    for (const path of ["/api/directory/listings", "/api/directory/projects", "/api/directory/publications", "/api/directory/publications/doi%3A10.0000%2Fabsent"]) {
      const response = await get(env, path);
      assert.equal(response.headers.get("access-control-allow-origin"), "*", path);
      assert.match(response.headers.get("content-type")!, /application\/json/, path);
    }
    const preflight = await worker.fetch(
      new Request(origin + "/api/directory/listings?q=x", { method: "OPTIONS", headers: { origin: "https://example.org", "access-control-request-method": "GET" } }),
      env,
      {},
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
    assert.match(preflight.headers.get("access-control-allow-methods")!, /GET/);
    assert.equal((await get(env, "/api/directory/listings", "POST")).headers.get("access-control-allow-origin"), "*");
    assert.equal((await get(env, "/discover/works")).headers.get("access-control-allow-origin"), null, "HTML pages are unchanged");
  } finally {
    close();
  }
});

test("static llms.txt and the regional directory generator expose the unified Commons entry points", async () => {
  const { llmsTxt } = await import("../src/lib/canonical");
  const { regionalDataLlms } = await import("../src/ingest/regional-data-surfaces");
  const llms = readFileSync("public/llms.txt", "utf8");
  const origin = "https://thevalleydesk.org";
  assert.equal(llms, llmsTxt(origin, true, true, true, true, true) + regionalDataLlms(origin));
  assert.doesNotMatch(llmsTxt(origin), /search_commons/);
  assert.match(llmsTxt(origin), /find_editions/);
  assert.match(llms, /OpenAPI 3\.1 covers the research directory and Data Commons/);
  assert.match(llms, /search_commons, get_hospital, query_340b, query_hospital_prices/);
  assert.match(llms, /api\/data\/v1\/resolve\?id=/);
  assert.match(llms, /kind \(one of publication, project, study, dataset, regional-data\)/);
  assert.match(llms, /\/api\/openapi\.json/);
  assert.match(llms, /\/api\/directory\/regional-data/);
});

test("study detail reaches the page, the API and the assistant, and is optional", async () => {
  const id = "NCT00000002";
  const source = "https://clinicaltrials.gov/study/" + id;
  const study = {
    id, title: "Example recruiting study", type: "INTERVENTIONAL", status: "RECRUITING", phases: ["PHASE2"],
    first_posted: "2020-01-02", last_updated: "2024-11-18", conditions: ["Asthma"],
    sites: [
      { facility: "Example clinic", city: "Philadelphia", state: "PA", zip: "19104", county: "Philadelphia", status: "RECRUITING", kind: "named", display_name: "Example Clinic Campus", flags: [], institution_ids: [], match: "name" },
      { facility: "Site 12", city: "Camden", state: "NJ", zip: "08103", county: "Camden", status: null, kind: "placeholder", display_name: "Site 12", flags: [], institution_ids: [], match: null },
    ],
    institutions: [], counties: ["Camden", "Philadelphia"], source, url: source, label: "Verified",
    connection: "ClinicalTrials.gov lists a study site in the Delaware Valley.", added: "2026-11-22", checked: "2026-12-23",
    sponsor: { name: "Example University", class: "OTHER" }, collaborators: [{ name: "Example Institute", class: "NIH" }],
    enrollment: { count: 1200, type: "ESTIMATED" },
    age: { min: "18 Years", max: null, min_years: 18, max_years: null, groups: ["ADULT"] }, sex: "FEMALE", healthy_volunteers: false,
    interventions: [{ type: "DRUG", name: "Drug A" }], primary_outcomes: [{ measure: "Attacks", time_frame: "1 year" }],
    why_stopped: null, design: { allocation: "RANDOMIZED" }, has_results: false, conditions_mesh: ["Asthma"], conditions_mesh_ancestors: ["Lung Diseases"],
    start: { date: "2024-01", type: "ACTUAL" }, primary_completion: { date: "2027-01", type: "ESTIMATED" }, completion: null,
    sites_total: 9, countries_total: 2, regional_sites: 2, placeholder_sites: 1, institutions_named: [], institutions_credit_trials: [],
    institution_counties: [], stale_recruiting: true, lead_regional: null, topic: "Disease research", topic_basis: ["Asthma"], topic_assigned_by: "rule mesh-v1",
  };
  const { env, sqlite, close } = directory(study, true);
  try {
    sqlite.exec("UPDATE study_visibility SET enabled=1");
    sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
    const html = await (await get(env, "/discover/study/" + id)).text();
    for (const shown of [/Example University/, /Enrollment<\/dt><dd>1,200 estimated/, /Ages<\/dt><dd>18 Years and older/, /Sex<\/dt><dd>Female/,
      /Start<\/dt><dd><time[^>]*>[^<]*2024<\/time> \(actual\)/, /Results posted<\/dt><dd>No/, /Sites here<\/strong> · 2 of 9 sites · 2 countries/,
      /Example Clinic Campus/, /Site name not published/, /Recruiting, not updated in over a year/, /assigned by rule/])
      assert.match(html, shown);
    assert.doesNotMatch(html, /Site 12|date added|Date added|Lung Diseases|Attacks.*Attacks/);
    const api = (await (await get(env, "/api/directory/studies/" + id)).json()).study;
    assert.equal(api.sponsor.name, "Example University");
    assert.equal(api.sites_total, 9);
    assert.equal(api.stale_recruiting, true);
    assert.deepEqual(api.primary_outcomes, ["Attacks"]);
    for (const left of ["conditions_mesh_ancestors", "topic_basis", "institution_counties", "eligibility", "contacts"]) assert.ok(!(left in api), left);
    assert.ok(!("match" in api.sites[0]) && api.sites[1].kind === "placeholder");
    const listed = (await (await get(env, "/api/directory/studies?q=asthma")).json()).items?.[0] ?? (await (await get(env, "/api/directory/studies?q=asthma")).json()).studies?.[0];
    assert.ok(listed && !("age" in listed), "listing records carry no detail");
    assert.match(await (await get(env, "/discover/works?kind=study&q=asthma")).text(), /Sponsor Example University[\s\S]*Enrollment 1,200 estimated/);
    const fetched = (await call(env, "fetch", { id: origin + "/discover/study/" + id })).structuredContent.metadata;
    assert.equal(fetched.sponsor.name, "Example University");
    assert.equal(fetched.sites_total, 9);
    assert.equal(fetched.sites[1].display_name, "Site name not published");
    assert.equal(fetched.has_results, false);
    const found = (await call(env, "search", { kind: "study" })).structuredContent.results[0];
    assert.equal(found.enrollment.count, 1200);
    assert.equal(found.overall_status, "Recruiting");
    assert.equal(found.source_checked, study.checked);
    assert.equal(found.matching_sites[1].status, null);
    assert.doesNotMatch(JSON.stringify([found, fetched]), /Site 12/);
    for (const [county, expected] of [["Camden", 0], ["Philadelphia", 1]]) {
      const page = await call(env, "search", { kind: "study", county, local_recruiting: 1 });
      assert.equal(page.structuredContent.results.length, expected);
      if (expected) assert.deepEqual(page.structuredContent.results[0].matching_sites.map((s: any) => s.status), ["RECRUITING"]);
    }
    // Without the table the page is the listing as it was.
    sqlite.exec("DROP TABLE research_study_places; DROP TABLE research_study_details");
    const bare = await get(env, "/discover/study/" + id);
    assert.equal(bare.status, 200);
    const plain = await bare.text();
    assert.match(plain, /Example Clinic Campus/);
    assert.doesNotMatch(plain, /Ages<|Results posted|not updated in over a year/);
    assert.equal((await (await get(env, "/api/directory/studies/" + id)).json()).study.age, undefined);
    assert.equal((await get(env, "/api/directory/studies?institution=penn-medicine&county=camden")).status, 200);
  } finally {
    close();
  }
});

test("find_editions uses dated public evidence without database access", async () => {
  const env = { DIRECTORY_PUBLIC_ENABLED: "true" };
  const lookup = async (args: Record<string, unknown>) => {
    const result = await call(env, "find_editions", args);
    assert.equal(result.isError, false, result.content[0].text.slice(0, 100));
    assert.ok(Buffer.byteLength(result.content[0].text) <= limits.resultBytes);
    return result.structuredContent;
  };
  for (const q of ["C27016", "uninsured poverty", "Philadelphia 19–64 2020-2024 poverty", "Bucks insurance poverty"]) {
    const matched = await lookup({ q, kind: "answer" });
    assert.equal(matched.total, 1, q);
    assert.equal(matched.results[0].id, "poverty-insurance");
  }
  for (const q of ["sleep 2023", "Camden diabetes 2022", "CHART 2025", "C27016 2016"]) {
    assert.equal((await lookup({ q, kind: "answer" })).total, 0, q);
  }
  for (const q of ["adult poverty", "Bucks diabetes 2023", "CHART 2024", "Camden sleep 2022"]) {
    assert.equal((await lookup({ q, kind: "answer" })).total, 1, q);
  }
  for (const q of ["overdose death", "overdoses 2022"]) {
    assert.equal((await lookup({ q, kind: "answer" })).total, 2, q);
  }
  const answers = await lookup({ q: "Philadelphia OVERDOSE", kind: "answer" });
  assert.equal(answers.total, 2);
  assert.equal(answers.results[0].latest, true);
  const prior = (await lookup({ id: "overdoses", edition: "2025-04-29" })).results[0];
  assert.equal(prior.latest, false);
  assert.equal(prior.api, origin + "/api/data/v1/answers/overdoses/2025-04-29");
  assert.equal(prior.files[1].url, origin + "/data-answers/overdoses/2025-04-29/counts.csv");
  const first = await lookup({});
  assert.equal(first.results.length, 10);
  const seen = new Set<string>();
  for (let page = first; ; page = await lookup({ offset: page.next_offset })) {
    for (const row of page.results) {
      assert.ok(row.answer && row.scope && row.source.name && row.source.url && row.files.length);
      assert.equal(seen.has(row.api), false);
      seen.add(row.api);
    }
    if (!page.truncated) break;
  }
  assert.equal(seen.size, first.total);
  const graphic = (await lookup({ kind: "graphic", id: "emergency-visits" })).results[0];
  assert.equal(graphic.api, origin + "/api/data/v1/graphics/emergency-visits/" + graphic.edition);
  assert.match(graphic.files[1].url, /emergency-visits\/manifest.json$/);
  assert.equal((await lookup({ kind: "answer", id: "emergency-visits" })).total, 0);
  assert.equal((await call(env, "find_editions", { kind: "regional-data" })).isError, true);
  const disabled = { DIRECTORY_PUBLIC_ENABLED: "false", ASSETS: { fetch: async () => new Response("", { status: 404 }) } };
  const hidden = await worker.fetch(new Request(origin + "/mcp", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "find_editions", arguments: {} } }),
  }), disabled, {});
  assert.equal(hidden.status, 404);
});
