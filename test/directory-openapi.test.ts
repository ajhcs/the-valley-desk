// The OpenAPI document must describe every JSON route and query parameter the directory serves.
// Routes and parameters are read from the handler's own source, so a new route or filter that is
// not added to src/ingest/public-directory-openapi.ts fails here.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import worker from "../worker.js";
import { openApiDocument, openApiPath } from "../src/ingest/public-directory-openapi";
import { jsonAlternate } from "../src/ingest/public-directory-page";
import { datasetFields, fields, recordFieldsByKind } from "../src/ingest/public-directory-research";
import { directoryNotificationPath } from "../src/ingest/directory-notifications";

const origin = "https://thevalleydesk.org";
const env = { DIRECTORY_PUBLIC_ENABLED: "true" };
const doc = openApiDocument(origin) as any;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : path.endsWith(".ts") ? [path] : [];
  });
}

/** Query parameters the directory handler reads. Page-only parameters are listed and excluded. */
function handlerParameters() {
  // Page-only: software explorer, sent notice, pager cursor, What's new display
  // mode and the Connections comparison partner. JSON ignores these controls.
  const pageOnly = new Set(["tools", "sent", "after", "before", "mode", "partner"]);
  const read = new Set<string>([...fields, "label", ...datasetFields, ...Object.values(recordFieldsByKind).flat()]);
  for (const file of ["src/ingest/public-directory.ts", "src/ingest/public-directory-research.ts"]) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/\b(?:params|searchParams|query)\.(?:get|getAll)\("([a-z_]+)"\)/g)) read.add(match[1]);
    // Date bounds are read as key + "_from" and key + "_to" from a [key, column] table.
    const dates = /for \(const \[key, column\] of (\[\[[^\n]*?\]\])\)/.exec(source);
    if (file.endsWith("research.ts")) {
      assert.ok(dates, "date bound table found in public-directory-research.ts");
      for (const [key] of JSON.parse(dates![1]) as [string, string][]) read.add(key + "_from").add(key + "_to");
    }
  }
  return [...read].filter((name) => !pageOnly.has(name)).sort();
}

test("the OpenAPI document lists every /api/directory route the code defines", async () => {
  const literals = new Set<string>();
  for (const file of sources("src")) {
    for (const match of readFileSync(file, "utf8").matchAll(/"(\/api\/directory\/[a-z-]+)"/g)) literals.add(match[1]);
  }
  // The operator notification endpoint is private and served by its own handler.
  literals.delete(directoryNotificationPath);
  assert.ok(literals.size >= 6, "found the route constants");
  // Outside /api/directory/, the document may describe only the routes allowed here.
  const allowedElsewhere = ["/api/data/v1/provenance"];
  assert.deepEqual(Object.keys(doc.paths).filter((path) => !path.startsWith("/api/directory/")).sort(), allowedElsewhere);
  const documented = Object.keys(doc.paths).filter((path) => path.startsWith("/api/directory/")).sort();
  const expected = [...literals].flatMap((path) => (path.endsWith("/listings") ? [path] : [path, path + "/{id}"])).sort();
  assert.deepEqual(documented, expected);
  // Each documented route is a JSON route of the directory handler.
  for (const path of documented) {
    const example = doc.paths[path].get.parameters.find((p: { in: string }) => p.in === "path")?.example;
    const url = path.replace("{id}", encodeURIComponent(example ?? ""));
    const response = await worker.fetch(new Request(origin + url), { ...env, VALLEY_DESK_DB: undefined }, {});
    assert.match(response.headers.get("content-type") ?? "", /application\/json/, path);
    assert.equal(response.headers.get("access-control-allow-origin"), "*", path);
  }
});

test("the OpenAPI document lists every query parameter the search routes read", () => {
  const listings = doc.paths["/api/directory/listings"].get.parameters.filter((p: { in: string }) => p.in === "query").map((p: { name: string }) => p.name);
  const read = handlerParameters();
  for (const name of read) assert.ok(listings.includes(name), `${name} is read by the handler but missing from the OpenAPI document`);
  assert.deepEqual([...listings].sort(), read, "only API filters, exactly once");
  for (const name of ["q", "kind", "institution", "topic", "county", "label", "access", "datatype", "repository", "date_from", "date_to", "added_from", "added_to", "sort", "page"]) {
    assert.ok(listings.includes(name), name);
  }
  const scoped: Record<string, string> = {
    language: "project", license: "project", owner: "project", paper: "project", type: "publication", site: "study", status: "study", local_recruiting: "study",
    publisher: "regional-data", granularity: "regional-data", time_span: "regional-data",
  };
  for (const [name, kind] of Object.entries(scoped)) {
    const parameter = doc.paths["/api/directory/listings"].get.parameters.find((p: { name: string }) => p.name === name);
    assert.ok(parameter, name);
    assert.match(parameter.description, new RegExp("kind=" + kind + "\\b"));
    assert.equal(parameter.schema.type, "string");
    if (name === "site") {
      assert.equal(parameter.schema.maxLength, 120);
      assert.match(parameter.description, /Substring.*same site/);
    }
  }
  for (const [path, kind] of Object.entries({
    "/api/directory/publications": "publication", "/api/directory/studies": "study",
    "/api/directory/datasets": "dataset", "/api/directory/regional-data": "regional-data",
  })) {
    const names = doc.paths[path].get.parameters.map((p: { name: string }) => p.name);
    assert.deepEqual(names, listings.filter((name: string) => name !== "kind" && (!scoped[name] || scoped[name] === kind)), path);
  }
  assert.deepEqual(doc.paths["/api/directory/projects"].get.parameters, [], "the full software catalog has no filters");
  const sort = doc.paths["/api/directory/listings"].get.parameters.find((p: { name: string }) => p.name === "sort");
  for (const value of ["activity", "original", "name", "added"]) assert.ok(sort.schema.enum.includes(value), value);
  assert.match(sort.description, /activity \(recommended\)/);
  for (const name of ["added_from", "added_to"]) {
    assert.match(doc.paths["/api/directory/listings"].get.parameters.find((p: { name: string }) => p.name === name).description, /added to the directory, not a source date/);
  }
});

test("alternate JSON links keep applicable filters without forwarding HTML-only controls", () => {
  assert.equal(jsonAlternate("/discover/new?mode=updated"), undefined);
  // Readers are not offered the date added. An old mode=new link reads as source activity.
  assert.equal(jsonAlternate("/discover/new?mode=new&date_from=2025&date_to=2026"),
    "/api/directory/listings?date_from=2025&date_to=2026&sort=activity");
  assert.equal(jsonAlternate("/discover/works?kind=study&site=Camden&view=compact&partner=upenn"),
    "/api/directory/listings?kind=study&site=Camden");
  assert.equal(jsonAlternate("/discover/datasets?kind=regional-data&publisher=Example+agency"),
    "/api/directory/regional-data?publisher=Example+agency");
  assert.equal(jsonAlternate("/discover/datasets?kind=dataset&access=open"), "/api/directory/datasets?access=open");
  assert.equal(jsonAlternate("/discover/datasets", "both"), undefined);
  assert.equal(jsonAlternate("/discover/datasets", "dataset"), "/api/directory/datasets");
  assert.equal(jsonAlternate("/discover/datasets?publisher=Agency", "regional-data"), "/api/directory/regional-data?publisher=Agency");
  assert.equal(jsonAlternate("/discover/datasets?kind=dataset", "regional-data"), undefined);
});

test("the Worker serves the OpenAPI document with CORS", async () => {
  assert.equal(doc.openapi, "3.1.0");
  assert.equal(doc.components.schemas.Page.properties.page_size.const, 24);
  for (const [path, item] of Object.entries(doc.paths) as [string, any][]) {
    for (const ref of JSON.stringify(item).matchAll(/"#\/components\/schemas\/(\w+)"/g)) assert.ok(doc.components.schemas[ref[1]], path + " " + ref[1]);
  }
  const response = await worker.fetch(new Request(origin + openApiPath), env, {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("content-type")!, /application\/json/);
  assert.deepEqual(await response.json(), JSON.parse(JSON.stringify(doc)));
  const preflight = await worker.fetch(new Request(origin + openApiPath, { method: "OPTIONS" }), env, {});
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
  const assets = { fetch: async () => new Response("Not found", { status: 404 }) };
  assert.equal((await worker.fetch(new Request(origin + openApiPath), { ASSETS: assets }, {})).status, 404, "hidden while the directory is off");
});

test("the OpenAPI document lists every Data Commons provenance parameter the handler reads", async () => {
  const documented = doc.paths["/api/data/v1/provenance"].get.parameters.map((p: { name: string }) => p.name).sort();
  const source = readFileSync("src/data/commons-provenance.ts", "utf8");
  const read = new Set<string>();
  for (const match of source.matchAll(/\bparams\.get\("([a-z_]+)"\)/g)) read.add(match[1]);
  for (const name of ["sex", "race", "age", "other"]) read.add(name);
  for (const name of read) assert.ok(documented.includes(name), `${name} is read by the provenance handler but missing from the OpenAPI document`);
  assert.deepEqual(documented, [...read].sort());
  // The handler refuses a parameter the document does not list.
  const response = await worker.fetch(new Request(origin + "/api/data/v1/provenance?measure_id=x&unlisted=1"), { ...env, VALLEY_DATA_DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }) }), all: async () => ({ results: [] }) }) } }, {});
  assert.equal(response.status, 400);
  assert.match((await response.json()).message, /Unknown parameter unlisted/);
});

test("the clinical study schema describes the stored registry detail and leaves out private fields", () => {
  const study = doc.components.schemas.ClinicalStudy.properties;
  for (const name of ["sponsor", "enrollment", "sites_total", "countries_total", "age", "sex", "healthy_volunteers", "interventions", "design",
    "start", "primary_completion", "completion", "why_stopped", "has_results", "collaborators", "conditions_mesh", "primary_outcomes",
    "lead_regional", "stale_recruiting", "topic", "topic_assigned_by"]) assert.ok(study[name], name);
  assert.deepEqual(Object.keys(study.sites.items.properties).sort(), ["city", "county", "display_name", "facility", "kind", "state", "status", "zip"]);
  for (const name of ["eligibility", "contacts", "investigators", "conditions_mesh_ancestors", "topic_basis"]) assert.ok(!(name in study), name);
});
