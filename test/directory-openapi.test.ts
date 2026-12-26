// The OpenAPI document must describe every JSON route and query parameter the directory serves.
// Routes and parameters are read from the handler's own source, so a new route or filter that is
// not added to src/ingest/public-directory-openapi.ts fails here.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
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
  const allowedElsewhere = ["/api/data/v1/provenance", "/api/data/v1/search", "/api/data/v1/resolve", "/api/data/v1/datasets", ...["graphics", "answers"].flatMap(name =>
    ["", "/{slug}", "/{slug}/{edition}"].map(suffix => "/api/data/v1/" + name + suffix))].sort();
  assert.deepEqual(Object.keys(doc.paths).filter((path) => !path.startsWith("/api/directory/")).sort(), allowedElsewhere);
  const documented = Object.keys(doc.paths).filter((path) => path.startsWith("/api/directory/")).sort();
  const expected = [...literals].flatMap((path) => (path.endsWith("/listings") ? [path] : [path, path + "/{id}"])).sort();
  expected.push("/api/directory/drawings/journals", "/api/directory/drawings/studies", "/api/directory/drawings/studies/cohorts");
  assert.deepEqual(documented, expected.sort());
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

test("Commons discovery documents the Worker selectors, dataset links and CSV columns", async t => {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync("migrations-data").sort()) {
    if (file.endsWith(".sql")) sql.exec(readFileSync("migrations-data/" + file, "utf8"));
  }
  sql.exec(`
    INSERT INTO commons_unified_release(id,generation,revision,loaded,about) VALUES(1,1,'r1','2026-12-01','{}');
    INSERT INTO commons_search(name,terms,generation,kind,id,weight) VALUES('Sleep','Health',1,'dataset','regional:sleep',1);
    INSERT INTO datasets(id,title,publisher,source_url,citation,kind,loaded,row_count,revision)
      VALUES('regional:sleep','Sleep','Example','https://example.org','Example','observations','2026-12-01',1,'r1');
  `);
  const db = { prepare(text: string) {
    const all = async (...args: string[]) => ({ results: sql.prepare(text).all(...args) });
    return { all, bind: (...args: string[]) => ({ all: () => all(...args) }) };
  } };
  const base = "/api/data/v1/";
  const get = (path: string) => worker.fetch(new Request(new URL(path, origin + base)), { ...env, VALLEY_DATA_DB: db }, {});
  for (const [path, key, params] of [
    ["search?q=sleep", "results", ["q", "kind", "county", "system", "size", "format"]],
    ["resolve?id=regional%3Asleep", "matches", ["id"]],
    ["datasets", "datasets", []],
  ] as const) {
    const operation = doc.paths[base + path.split("?")[0]].get;
    assert.deepEqual(operation.parameters.map((p: any) => p.name), params);
    if (params.length) assert.equal(operation.parameters[0].required, true);
    const ref = operation.responses[200].content["application/json"].schema.$ref;
    const schema = doc.components.schemas[ref.split("/").pop()];
    const body = await (await get(path)).json();
    for (const name of schema.required) assert.ok(Object.hasOwn(body, name), name);
    const item = schema.properties[key].items;
    const row = body[key][0];
    for (const name of item.required) assert.ok(Object.hasOwn(row, name), name);
    assert.equal(item.properties.provenance.format, "uri");
    assert.equal(row.provenance, origin + base + "provenance?dataset_id=regional%3Asleep");
    assert.equal((await get(row.provenance)).status, 200);
    const prefix = key === "datasets" ? "/discover" : "/api/directory";
    assert.equal(row.page ?? row.href, origin + prefix + "/regional-data/regional%3Asleep");
  }
  assert.ok(doc.paths[base + "search"].get.responses[200].content["text/csv"]);
  const csv = await (await get("search?q=sleep&format=csv")).text();
  assert.equal(csv.split(/\r?\n/)[0], "kind,id,name,county_fips,county,href");
  for (const path of ["resolve", "resolve?id=a&id=b", "resolve?id=a&kind=dataset", "search?q=heart&kind=code&county=Bucks"]) {
    assert.equal((await get(path)).status, 400, path);
  }
});

test("published comparison examples resolve through the Worker, including dated evidence links", async () => {
  const get = (path: string, method = "GET") => worker.fetch(new Request(new URL(path, origin), { method }), env, {});
  const spec = await (await get(openApiPath)).json();
  for (const name of ["graphics", "answers"]) {
    const base = "/api/data/v1/" + name;
    for (const path of [base, base + "/{slug}", base + "/{slug}/{edition}"]) {
      const operation = spec.paths[path].get;
      let example = path;
      for (const param of operation.parameters) {
        if (param.in === "path") example = example.replace("{" + param.name + "}", param.example);
        else if (param.example) example += "?" + new URLSearchParams({ [param.name]: param.example });
      }
      const response = await get(example);
      assert.equal(response.status, 200, example);
      if (name === "graphics") {
        assert.ok(operation.responses[503]);
        const paused = await worker.fetch(new Request(origin + example), { ...env, COMMONS_GRAPHICS_PAUSED: "true" }, {});
        assert.equal(paused.status, 503);
        assert.equal(paused.headers.get("retry-after"), "600");
      }
      assert.equal(response.headers.get("access-control-allow-origin"), "*");
      const body = await response.json();
      const schema = operation.responses[200].content["application/json"].schema.$ref.split("/").pop();
      for (const field of spec.components.schemas[schema].required) assert.ok(Object.hasOwn(body, field), example + " " + field);
      if (path !== base) {
        assert.deepEqual(await (await get(body.api)).json(), body);
        if (name === "answers") assert.equal(body.edition, "2025-04-29");
      } else if (name === "graphics") {
        assert.ok(body.graphics.some((item: any) => item.id === "emergency-visits"));
      } else assert.ok(body.questions.some((item: any) => item.id === "overdoses"));
      const preflight = await get(example, "OPTIONS");
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
      const disabled = await worker.fetch(new Request(origin + example), { ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }, {});
      assert.equal(disabled.status, 404);
    }
  }
  const matches = await (await get("/api/data/v1/graphics?q=emergency+visits")).json();
  assert.ok(matches.graphics.some((item: any) => item.id === "emergency-visits"));
  assert.equal((await get("/api/data/v1/graphics?q=a&q=b")).status, 400);
  assert.equal((await get("/api/data/v1/answers/overdoses?as_of=2000-01-01")).status, 404);
  assert.equal((await get("/api/data/v1/answers/overdoses/2025-04-29?as_of=2025-04-30")).status, 400);
});
