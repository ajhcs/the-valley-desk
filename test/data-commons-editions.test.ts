import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { z } from "zod";
import ledger from "../graphics/corrections.json" with { type: "json" };
import { graphicCorrectionSchema } from "../src/data/graphic-correction";
import worker from "../worker.js";
import { findEditions } from "../src/assistant/editions";
import { buildGraphics } from "../scripts/graphics/build.mjs";
import { html } from "../src/ingest/public-directory-ui";

const origin = "https://thevalleydesk.org";
const api = "/api/data/v1/";
const reader = "/discover/data/";
const pathname = (url: string) => new URL(url).pathname;
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const ask = (path: string, method = "GET", enabled = true, assets?: (request: Request) => Response) =>
  worker.fetch(new Request(new URL(path, origin), { method }), {
    DIRECTORY_PUBLIC_ENABLED: String(enabled), ASSETS: { fetch: assets ?? (() => new Response(null, { status: 404 })) },
  }, {});

async function read(path: string, mime: string) {
  const response = await ask(path);
  assert.equal(response.status, 200, path);
  assert.ok(response.headers.get("content-type")?.startsWith(mime), path);
  return response;
}
const json = async (path: string) => (await read(path, "application/json")).json();
const page = async (path: string) => (await read(path, "text/html")).text();

function dataset(body: string, canonical: string) {
  assert.ok(body.includes('rel="canonical" href="' + canonical + '"'), canonical);
  const data = [...body.matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs)]
    .map(m => JSON.parse(m[1])).find(item => item["@type"] === "Dataset");
  assert.equal(data?.url, canonical);
  assert.ok(data.distribution.length, canonical);
  return data;
}

test("reader and API routes honor the directory switch, HEAD and method restrictions without a database", async () => {
  for (const path of ["graphics", "graphics/emergency-visits", "answers", "answers/overdoses/2025-04-29"]) {
    for (const root of [api, reader]) {
      const url = root + path;
      assert.equal((await ask(url, "GET", false)).status, 404, url);
      const head = await ask(url, "HEAD");
      assert.equal(head.status, 200, url);
      assert.equal(await head.text(), "");
      assert.equal((await ask(url, "POST")).status, 405, url);
      if (root === api) {
        for (const method of ["GET", "OPTIONS"]) {
          const response = await ask(url, method);
          assert.equal(response.status, method === "GET" ? 200 : 204);
          assert.equal(response.headers.get("access-control-allow-origin"), "*");
          assert.match(response.headers.get("access-control-allow-methods")!, /HEAD/);
        }
      }
    }
  }
});

test("a temporary graphics pause leaves research answers, data downloads and the directory switch intact", async () => {
  let reads = 0;
  const request = (url: string, method = "GET", enabled = true) =>
    worker.fetch(new Request(new URL(url, origin), { method }), {
      DIRECTORY_PUBLIC_ENABLED: String(enabled), COMMONS_GRAPHICS_PAUSED: "true",
      ASSETS: { fetch: () => { reads++; return new Response("file"); } },
    }, {});
  for (const url of [reader + "graphics", reader + "graphics/emergency-visits/2026-12-24/data",
    api + "graphics/", api + "graphics/emergency-visits", "/graphic-assets/2026-12-24/a.js",
    "/graphic-resources/2026-12-24/emergency-visits/manifest.json"]) {
    assert.equal((await request(url, "GET", false)).status, 404);
    for (const method of ["GET", "HEAD"]) {
      const r = await request(url, method);
      assert.equal(r.status, 503, url);
      assert.equal(r.headers.get("retry-after"), "600");
      assert.equal(r.headers.get("cache-control"), "no-store");
      if (method === "HEAD") assert.equal(await r.text(), "");
      else if (url.startsWith(api)) assert.match((await r.json()).error, /temporarily/);
      else assert.match(await r.text(), /temporarily/);
    }
  }
  assert.equal(reads, 0);
  for (const url of [api + "answers", reader + "answers", "/data-answers/overdoses/example.csv"]) {
    assert.equal((await request(url)).status, 200, url);
  }
  assert.equal(reads, 1);
});

test("malformed paths, dates, filters and oversized or repeated searches cannot select the default edition", async () => {
  for (const root of [api, reader]) {
    for (const path of ["graphics/no-such-graphic", "graphics//emergency-visits", "graphics/emergency-visits/extra",
      "answers//overdoses", "answers/no-such-answer", "answers/overdoses/2026-01-01", "answers/overdoses/2025-04-29/extra"]) {
      assert.equal((await ask(root + path)).status, 404, root + path);
    }
    for (const path of ["graphics?q=a&q=b", "graphics?q=" + "a".repeat(161), "answers/overdoses?as_of=2026-02-31",
      "answers/overdoses?as_of=2025-05-01&as_of=2026-06-01", "answers/overdoses/2025-04-29?as_of=2026-01-01",
      "answers/county-coverage?county=99999"]) {
      assert.equal((await ask(root + path)).status, 400, root + path);
    }
    assert.equal((await ask(root + "graphics?q=" + "a".repeat(160))).status, 200);
    assert.equal((await ask(root + "answers/overdoses?as_of=2000-01-01")).status, 404);
  }
  assert.equal((await ask(api + "graphics?topic=care")).status, 400);
  assert.equal((await ask(api + "graphics/emergency-visits/2026-12-25")).status, 404);
  assert.equal((await json(api + "graphics?q=unmatched-xyzzy")).total, 0);
  const selection = await page(reader + "graphics/emergency-visits?hospital=example");
  assert.match(selection, /Opening comparison/);
  assert.match(selection, /noindex/);
});

test("all four answer editions have replayable links, script-free findings and local evidence", async () => {
  const { questions } = await json(api + "answers");
  const index = await page(reader + "answers");
  assert.deepEqual(questions.map((q: any) => q.id).sort(), ["county-coverage", "overdoses", "poverty-insurance"]);
  const editions = new Set<string>();
  for (const question of questions) {
    const latest = await json(question.latest);
    assert.deepEqual(await json(api + "answers/" + question.id), latest);
    dataset(await page(question.url), latest.url);
    assert.ok(index.includes(pathname(latest.url)), latest.url);
    for (const record of question.editions) {
      editions.add(record.api);
      assert.equal(record.api, origin + api + "answers/" + question.id + "/" + record.edition);
      assert.deepEqual(await json(record.api), record);
      assert.ok(record.scope && record.source.name && record.source.url && record.answer);
      const body = await page(record.url);
      const schema = dataset(body, record.url);
      const visible = body.split("<body")[1].replace(/<script\b.*?<\/script>/gs, "");
      assert.match(visible, /<h1\b/);
      const files = new Set(record.files.map((file: any) => file.url));
      for (const file of record.files) {
        assert.equal(file.url, origin + "/data-answers/" + record.id + "/" + record.edition + "/" + file.name);
        assert.ok(readFileSync("public" + pathname(file.url)).length, file.url);
      }
      for (const file of schema.distribution) {
        assert.ok(files.has(file.contentUrl), file.contentUrl);
        assert.ok(visible.includes(pathname(file.contentUrl)), file.contentUrl);
      }
    }
  }
  assert.equal(editions.size, 4);
  const historic = await json(api + "answers/overdoses?as_of=2025-12-31");
  assert.equal(historic.edition, "2025-04-29");
  dataset(await page(reader + "answers/overdoses?as_of=2025-12-31"), historic.url);
});

test("fixed answer tables match the public files, dated API, MCP and reader metadata", async () => {
  const root = "/data-answers/";
  const index = root + "tables.v1.json";
  assert.ok((await page(reader + "answers")).includes(index));
  const frozen = readFileSync("public" + index);
  assert.equal(sha(frozen), "100cbd554d098febb20b24ee96dc3536687d46b97d38539ea8dd0ab351da0d65");
  const catalog = JSON.parse(frozen.toString());
  assert.equal(catalog.editions.length, 4);
  const all = (await json(api + "answers")).questions;
  const editions = all.flatMap((a: any) => a.editions);
  assert.deepEqual(catalog.editions.map((e: any) => e.id + "/" + e.edition).sort(),
    editions.filter((e: any) => e.files.some((file: any) => file.name === "tables.v1.json"))
      .map((e: any) => e.id + "/" + e.edition).sort());
  let total = 0;
  for (const { id, edition, manifest, tables } of catalog.editions) {
    const prefix = origin + root + id + "/" + edition + "/";
    const record = editions.find((e: any) => e.id === id && e.edition === edition);
    const files = new Set(record.files.map((f: any) => f.url));
    assert.equal(files.size, record.files.length);
    const assistant = findEditions(origin, { kind: "answer", id, edition })[0]!;
    assert.deepEqual(assistant.files, record.files);
    assert.equal("latest" in assistant && assistant.latest,
      all.find((q: any) => q.id === id).latest === record.api);
    const body = await page(record.url);
    const schema = dataset(body, record.url);
    const checked = (file: { url: string; sha256: string; bytes: number }) => {
      assert.ok(file.url.startsWith(prefix) && files.has(file.url), file.url);
      const bytes = readFileSync("public" + pathname(file.url));
      assert.equal(bytes.length, file.bytes);
      assert.equal(sha(bytes), file.sha256);
      return bytes;
    };
    assert.equal(manifest.url, prefix + "tables.v1.json");
    assert.ok(body.includes(pathname(manifest.url)));
    const spec = JSON.parse(checked(manifest).toString());
    assert.equal(spec.api, record.api);
    assert.equal(spec.page, record.url);
    checked(spec.record);
    assert.deepEqual(spec.tables.map((t: any) => t.name), tables);
    for (const table of spec.tables) {
      for (const file of [table.files.csv, table.files.json, table.files.parquet]) {
        checked(file);
        assert.ok(schema.distribution.some((d: any) => d.contentUrl === file.url && d.encodingFormat === file.media_type));
      }
      const rows = JSON.parse(checked(table.files.json).toString());
      assert.equal(rows.length, table.rows);
      assert.deepEqual(Object.keys(rows[0]), Object.keys(table.columns));
      if (table.name === "counts") {
        assert.ok(rows.every((row: any) => row.evidence_through === edition));
        assert.equal(rows.find((row: any) => row.year === 2024).count, edition === "2025-04-29" ? null : 1069);
      }
      if (table.name === "grid") assert.equal(rows.filter((r: any) => r.estimate === null).length, 350);
      if (table.name === "census") assert.ok(rows.some((r: any) => r.GEO_ID === "0500000US34005" && r.geo_code === "34005"));
      total += rows.length;
    }
  }
  assert.equal(total, 2738);
});

test("all 57 opening comparisons agree across the catalog, reader and source page without running JavaScript", async () => {
  const { total, graphics } = await json(api + "graphics");
  assert.equal(total, 57);
  assert.equal(graphics.length, total);
  assert.equal(new Set(graphics.map((g: any) => g.id)).size, total);
  const index = await page(reader + "graphics");
  for (const graphic of graphics) {
    assert.equal(graphic.api, origin + api + "graphics/" + graphic.id + "/2026-12-24");
    assert.equal(graphic.url, origin + reader + "graphics/" + graphic.id + "/2026-12-24");
    assert.ok(index.includes(pathname(graphic.url)), graphic.url);
    const alias = await page(reader + "graphics/" + graphic.id);
    assert.equal(dataset(alias, graphic.url).url, graphic.url);
    assert.deepEqual(await json(api + "graphics/" + graphic.id), graphic);
    assert.deepEqual(await json(graphic.api), graphic);
    assert.ok(graphic.scope && graphic.opening_answer && graphic.source.name && graphic.source.url);
    for (const suffix of ["", "/data"]) {
      const body = await page(graphic.url + suffix);
      const schema = dataset(body, graphic.url);
      assert.equal(schema.identifier, graphic.api);
      assert.equal(schema.version, graphic.edition);
      assert.equal(schema.isBasedOn, graphic.source.url);
      assert.deepEqual(schema.distribution.map((d: any) => d.contentUrl), [graphic.data, graphic.manifest]);
      const visible = body.split("<body")[1];
      for (const value of [graphic.title, graphic.opening_answer, graphic.scope, graphic.source.name, graphic.source.url,
        pathname(graphic.manifest), pathname(graphic.data), pathname(graphic.api)]) {
        assert.ok(visible.includes(html(value)), graphic.id + " " + value);
      }
      const reviewed = ["drug-prices", "insurance-files", "system-prices"].includes(graphic.id);
      const query = reviewed ? "?review=2026-12-27" : "";
      assert.equal(body.includes('src="/graphic-assets/2026-12-24/' + graphic.id + '.js' + query + '"'), !suffix, graphic.id);
      if (reviewed) {
        assert.ok(graphic.manifest.endsWith("/manifest-review-2026-12-27.json"));
        assert.ok(graphic.data.endsWith("/edition-review-2026-12-27.json"));
        assert.equal(body.includes('rel="preload" href="' + pathname(graphic.data) + '"'), !suffix);
        if (suffix) for (const part of ["edition", "plans"]) for (const history of ["original", "review-2026-12-26"]) {
          assert.ok(visible.includes("/" + part + "-" + history + ".json"));
        }
      }
    }
  }
});

test("in-memory production manifests account for every public resource, checksum, table and column", async () => {
  const files = new Map<string, string>();
  for (const { name, source } of await buildGraphics()) files.set("/" + name, source);
  const resources = new Set([...files.keys()].filter(key => key.startsWith("/graphic-resources/")));
  const { graphics } = await json(api + "graphics");
  for (const graphic of graphics) {
    for (const ext of ["css", "js"]) assert.ok(files.has("/graphic-assets/2026-12-24/" + graphic.id + "." + ext), graphic.id);
    const path = pathname(graphic.manifest);
    const manifest = JSON.parse(files.get(path)!);
    resources.delete(path);
    if (manifest.reviewed) {
      const alias = path.replace("-review-" + manifest.reviewed, "");
      assert.equal(files.get(alias), files.get(path));
      resources.delete(alias);
      for (const item of manifest.aliases) {
        assert.ok(manifest.history.some((f: any) => f.path === item.target));
        assert.equal(files.get(item.path), files.get(item.target));
        // A page opened before the review asks for the plain path. Its bytes never change.
        const slug = item.path.split("/").at(-2);
        assert.equal(files.get(item.path), readFileSync("graphics/" + slug + "/edition.json", "utf8"));
        resources.delete(item.path);
      }
      const { changes } = manifest;
      assert.equal(sha(files.get(changes.path)!), changes.sha256);
      assert.equal(Buffer.byteLength(files.get(changes.path)!), changes.bytes);
      resources.delete(changes.path);
    }
    for (const item of manifest.history ?? []) {
      const previous = files.get(item.path)!;
      assert.equal(sha(previous), item.sha256);
      assert.equal(Buffer.byteLength(previous), item.bytes);
      assert.equal(JSON.parse(previous).query_sha256, item.query_sha256);
      assert.ok(!manifest.files.some((f: any) => f.path === item.path));
      resources.delete(item.path);
    }
    assert.equal(manifest.graphic, graphic.id);
    assert.equal(manifest.edition, graphic.edition);
    assert.ok(manifest.files.some((file: any) => file.path === pathname(graphic.data)), path);
    assert.equal(new Set(manifest.files.map((f: any) => f.path)).size, manifest.files.length, path);
    for (const file of manifest.files) {
      assert.match(file.path, /^\/graphic-resources\/2026-12-24\/[a-z\d-]+\/[a-z\d-]+\.(geo)?json$/);
      assert.ok(!file.path.endsWith("/queries.json"));
      const bytes = files.get(file.path)!;
      assert.ok(bytes, file.path);
      assert.equal(file.bytes, Buffer.byteLength(bytes), file.path);
      assert.equal(file.sha256, sha(bytes), file.path);
      resources.delete(file.path);
      const pack = JSON.parse(bytes);
      if (!pack.tables) {
        assert.notEqual(file.path, pathname(graphic.data));
        assert.equal(file.tables, undefined);
        continue;
      }
      assert.ok(Object.keys(pack.tables).length > 0, "empty opening or supporting tables for " + graphic.id);
      assert.equal(pack.edition, graphic.edition);
      assert.equal(pack.graphic, file.path.split("/").at(-2));
      assert.equal(file.query_sha256, sha(readFileSync("graphics/" + pack.graphic + "/queries.json")));
      assert.equal(file.query_sha256, pack.query_sha256);
      assert.deepEqual(file.tables.map((t: any) => t.name).sort(), Object.keys(pack.tables).sort());
      for (const table of file.tables) {
        const { columns, rows } = pack.tables[table.name];
        const label = file.path + " " + table.name;
        assert.deepEqual(table.columns, columns, label);
        assert.equal(table.rows, rows.length, label);
        assert.ok(columns.length && columns.every((c: string) => typeof c === "string" && c.trim()), label);
        assert.equal(new Set(columns).size, columns.length, label);
        assert.ok(rows.every((row: unknown) => Array.isArray(row) && row.length === columns.length), label);
      }
    }
  }
  assert.deepEqual([...resources], []);
});

test("dated asset bindings stay gated, preserve bytes and expose downloads to cross-origin clients", async () => {
  for (const [path, expectedType] of [
    ["/graphic-assets/2026-12-24/emergency-visits.js", "text/javascript"],
    ["/graphic-resources/2026-12-24/emergency-visits/edition.json", "application/json"],
    ["/data-answers/overdoses/2025-04-29/counts.csv", "text/csv"],
    ["/data-answers/tables.v1.json", "application/json"],
    ["/data-answers/poverty-insurance/2020-2024/census.v1.parquet", "application/vnd.apache.parquet"],
  ]) {
    let reads = 0;
    const assets = (request: Request) => {
      reads++;
      assert.equal(pathname(request.url), path);
      return new Response(request.method === "HEAD" ? null : "unchanged", { headers: { "content-type": "text/javascript" } });
    };
    assert.equal((await ask(path, "GET", false, assets)).status, 404);
    assert.equal((await ask(path, "POST", true, assets)).status, 405);
    const preflight = await ask(path, "OPTIONS", true, assets);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
    assert.equal(reads, 0);
    for (const method of ["GET", "HEAD"]) {
      const response = await ask(path, method, true, assets);
      assert.equal(response.status, 200);
      assert.ok(response.headers.get("content-type")?.startsWith(expectedType));
      assert.equal(response.headers.get("access-control-allow-origin"), "*");
      assert.equal(await response.text(), method === "HEAD" ? "" : "unchanged");
    }
    assert.equal(reads, 2);
  }
});

test("corrections preserve the edition and identify the source on the affected graphics only", async () => {
  const { graphics } = await json(api + "graphics");
  const overdoses = ["overdose-counts", "peak-overdoses"];
  const corrections = z.fromJSONSchema(graphicCorrectionSchema);
  const revised = ["hospital-beds", "hospital-inspections", "workplace-injuries", "billing-codes", "drug-prices", "insurance-files", "price-list-dates", "system-prices", ...overdoses].sort();
  assert.deepEqual(graphics.filter((g: any) => g.correction).map((g: any) => g.id).sort(), revised);
  const index = await page(reader + "graphics");
  for (const g of graphics.filter((g: any) => g.correction)) {
    corrections.parse(g.correction);
    assert.deepEqual((await json(g.api)).correction, g.correction);
    const { date, note, sources } = g.correction;
    const priceUpdate = ["drug-prices", "system-prices", "insurance-files", "billing-codes"].includes(g.id);
    assert.equal(date, priceUpdate || g.id === "hospital-beds" ? "2026-12-27" : "2026-12-26");
    assert.equal(g.edition, "2026-12-24");
    const [entry] = findEditions(origin, { kind: "graphic", id: g.id, edition: g.edition });
    assert.ok("correction" in entry);
    assert.deepEqual(entry.correction, g.correction);
    if (g.id === "hospital-inspections" || g.id === "workplace-injuries") {
      const inspections = g.id === "hospital-inspections";
      const waves = "scripts/regional-data/waves/";
      const releases = JSON.parse(readFileSync(waves + (inspections
        ? "hospital-oversight/inputs.json" : "hospital-workforce/releases.json"), "utf8"));
      const keys = inspections ? ["qcor.xlsx"] : ["2023", "2024", "2025"];
      assert.deepEqual(sources.map(({ url, sha256 }: any) => ({ url, sha256 })), keys.map(k => releases[k]));
      assert.match(note, inspections ? /six inspections.*K0000.*unclear/ : /usable.*staff count.*276,110 to 27,884,385/);
      const ids = inspections ? ["00RQ21", "270R21", "WRFL21", "XT7H21", "VCF421", "WP2L21"]
        : ["2489213", "2630805", "2701819", "3019252"];
      for (const id of ids) assert.ok(sources.some((s: any) => s.locator.includes(id)));
      for (const source of sources) {
        assert.equal(source.kind, "dataset");
        for (const invalid of [{ kind: "file" }, { sha256: "bad" }, { pages: [1] }, { ccn: "313027" }]) {
          assert.equal(corrections.safeParse({ date, note, sources: [{ ...source, ...invalid }] }).success, false);
        }
      }
      const digest = createHash("sha256").update(readFileSync("graphics/" + g.id + "/edition.json")).digest("hex");
      assert.equal(digest, inspections ? "5c436ea8b5cd1b73abd2d4afed3e337661ed0f0a30e9dbb06590c4b485548c7e"
        : "3e8ea5d2e24f549b486a05cdef357b0c5430b065514961019c6a2d7ba9d4ed9c");
    } else if (g.id === "hospital-beds") {
      assert.match(note, /73 beds for 2014.*30 beds for 2017 and 31 for 2018/);
      const pack = JSON.parse(readFileSync("graphics/hospital-beds/edition.json", "utf8")).tables.cost;
      const added = pack.rows.filter((r: any) => sources.some((s: any) => s.locator === "Report " + r[5]));
      assert.deepEqual(added.map((r: any) => [r[0], r[1], r[7]]),
        [["facility:390025", 2017, 30], ["facility:390025", 2018, 31], ["facility:394033", 2014, 73]]);
      const built = await buildGraphics(["hospital-beds"]);
      const file = (name: string) => built.find((f: any) => f.name === "graphic-resources/2026-12-24/hospital-beds/" + name)!.source;
      const first = JSON.parse(file("edition-original.json")).tables.cost.rows;
      assert.deepEqual(pack.rows.filter((r: any) => !added.includes(r)), first);
      const { history } = JSON.parse(file("manifest.json"));
      assert.deepEqual(history.map((h: any) => h.sha256), [sha(file("edition-original.json"))]);
    } else if (overdoses.includes(g.id)) {
      assert.match(note, /county of death, regardless of residence/);
      assert.match(note, /accidental deaths, deaths of undetermined intent and some homicides/);
      assert.match(note, /excludes suicides and intentional harm by poisoning/);
      assert.match(note, /counts are unchanged/);
      assert.deepEqual(sources, [{
        id: "pa-overdose-technical-notes", name: "Pennsylvania Department of Health overdose data technical notes",
        pages: [1, 3], url: "https://www.pa.gov/content/dam/copapwp-pagov/en/health/documents/topics/documents/opioids/OverdoseDataTechnicalNotes.pdf",
      }]);
    } else {
      if (priceUpdate) {
        assert.equal(g.correction.previous.length, 1);
        assert.equal(g.correction.previous[0].date, "2026-12-26");
        assert.match(note, g.id === "billing-codes" ? /listed code.*75 lists/ : /VA Community Care/);
        const proof = g.id === "billing-codes" ? "billing-codes/edition.json" : "pricing/review.json";
        assert.equal(sources[0].sha256, sha(readFileSync("graphics/" + proof)));
        if (g.id === "system-prices") {
          assert.match(g.opening_answer, /382.*200.*182.*191 each/);
          assert.match(note, /31 of 382.*227 to 200.*155 to 182/);
        }
      }
      const lawrence = priceUpdate ? g.correction.previous[0] : g.correction;
      assert.match(lawrence.note, /March 31, 2026/);
      assert.deepEqual(lawrence.sources.map((s: any) => s.ccn),
        ["drug-prices", "system-prices"].includes(g.id) ? ["313027", "393309"] : ["313027"]);
      assert.equal(lawrence.sources[0].updated, "2026-03-31");
      assert.equal(lawrence.sources[0].checked_on, "2026-12-02");
      for (const source of lawrence.sources) assert.match(source.sha256, /^[a-f0-9]{64}$/);
    }
    const href = 'href="' + pathname(g.url) + '/data#correction"';
    assert.ok(index.includes(href));
    const graphic = await page(g.url);
    assert.ok(graphic.includes(href));
    const body = await page(g.url + "/data");
    for (const view of [graphic, body]) {
      assert.equal(dataset(view, g.url).dateModified, date);
      for (const source of sources) if (source.locator) assert.ok(view.includes(html(source.locator)));
      assert.ok(view.includes('id="correction"') && view.includes(html(note)));
      assert.match(view, g.id === "hospital-beds" ? /Corrected December 27, 2026/ : /Corrected December 26, 2026/);
      if (priceUpdate) {
        assert.match(view, /Corrected December 27, 2026.*Corrected December 26, 2026/s);
        assert.ok(view.includes(html(g.correction.previous[0].note)));
      }
      if (overdoses.includes(g.id)) assert.match(view, /technical notes, pages 1 and 3<\/a>/);
      for (const source of sources) assert.ok(view.includes('href="' + html(source.url) + '"'));
    }
  }
});

test("later notices keep earlier dates, notes and sources on both pages and in discovery", async () => {
  const id = "price-list-dates", edition = ledger.edition;
  const path = api + "graphics/" + id + "/" + edition;
  const original = await json(path);
  const size = ledger.changes.length;
  try {
    const date = "2026-12-28";
    ledger.changes.push(
      { graphic: id, date, note: "Second notice.", sources: ["cms-2567"] },
      { graphic: id, date, note: "Third notice.", sources: ["osha-300a-2025"] },
    );
    const { correction } = await json(path);
    z.fromJSONSchema(graphicCorrectionSchema).parse(correction);
    assert.equal(correction.note, "Third notice.");
    assert.equal(correction.previous[0].note, "Second notice.");
    assert.deepEqual(correction.previous[1], original.correction);
    const [entry] = findEditions(origin, { kind: "graphic", id, edition });
    assert.ok("correction" in entry);
    assert.deepEqual(entry.correction, correction);
    for (const url of [original.url, original.url + "/data"]) {
      const view = await page(url);
      assert.equal(dataset(view, original.url).dateModified, date);
      assert.equal(view.match(/id="correction"/g)?.length, 1);
      assert.match(view, /Corrected December 28, 2026.*Third notice.*Second notice.*Corrected December 26, 2026/s);
      for (const notice of [correction, ...correction.previous]) {
        assert.ok(view.includes(html(notice.note)));
        for (const source of notice.sources) assert.ok(view.includes('href="' + html(source.url) + '"'));
      }
    }
  } finally {
    ledger.changes.splice(size);
  }
});
