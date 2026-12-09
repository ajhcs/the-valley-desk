// The OpenAPI document must describe every JSON route and query parameter the directory serves.
// Routes and parameters are read from the handler's own source, so a new route or filter that is
// not added to src/ingest/public-directory-openapi.ts fails here.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import worker from "../worker.js";
import { openApiDocument, openApiPath } from "../src/ingest/public-directory-openapi";
import { datasetFields, fields } from "../src/ingest/public-directory-research";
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
  // Page-only: software filters, the sent notice, and the pager's cursor, which the JSON routes ignore.
  const pageOnly = new Set(["tools", "sent", "after", "before"]);
  const read = new Set<string>([...fields, "label", ...datasetFields]);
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
  const documented = Object.keys(doc.paths).sort();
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
  for (const name of ["q", "kind", "institution", "topic", "county", "label", "access", "datatype", "repository", "date_from", "date_to", "added_from", "added_to", "sort", "page"]) {
    assert.ok(listings.includes(name), name);
  }
  for (const path of ["/api/directory/publications", "/api/directory/studies", "/api/directory/datasets", "/api/directory/regional-data"]) {
    const names = doc.paths[path].get.parameters.map((p: { name: string }) => p.name);
    assert.deepEqual(names, listings.filter((name: string) => name !== "kind"), path);
  }
  const sort = doc.paths["/api/directory/listings"].get.parameters.find((p: { name: string }) => p.name === "sort");
  for (const value of ["activity", "original", "name", "added"]) assert.ok(sort.schema.enum.includes(value), value);
  assert.match(sort.description, /activity \(recommended\)/);
  for (const name of ["added_from", "added_to"]) {
    assert.match(doc.paths["/api/directory/listings"].get.parameters.find((p: { name: string }) => p.name === name).description, /added to the directory, not a source date/);
  }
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
