import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
// @ts-expect-error The build helper is plain JavaScript.
import { buildDrawings, drawings, held } from "../scripts/drawings/build.mjs";
import { serveCommonsApi } from "../src/data/commons";
import { directoryAssetPath, serveDirectoryAsset } from "../src/ingest/public-directory-assets";

const origin = "https://example.org", ein = "231352685", returns = "regional:irs-990-hospital-filings";

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE measures(id TEXT PRIMARY KEY,dataset_id TEXT,source_field TEXT);
    CREATE TABLE observations(measure_id TEXT,geo_id TEXT,other TEXT,value REAL,marks TEXT NOT NULL DEFAULT '');
    CREATE TABLE institution_reports(reporter_id TEXT,source TEXT,source_record_id TEXT,period_start TEXT,period_end TEXT,source_url TEXT);
    CREATE TABLE institution_links(from_id TEXT,to_id TEXT,relationship TEXT);`);
  const value = (field: string, file: string, amount: number | null, marks = "", filer = ein) => {
    sql.prepare("INSERT OR IGNORE INTO measures VALUES(?,?,?)").run(field, returns, "IRS990/" + field);
    sql.prepare("INSERT INTO observations VALUES(?,?,?,?,?)").run(field, "filing-organization:" + filer, file, amount, marks);
  };
  for (const [file, end] of [["old", "2010-06-30"], ["new", "2025-06-30"]]) sql.prepare("INSERT INTO institution_reports VALUES(?,?,?,?,?,?)").run("reporter:irs-990:" + ein, returns, file!, end!.replace(/^(\d+)-06-30/, (_, y) => `${y - 1}-07-01`), end!, "https://irs.example/" + file);
  sql.prepare("INSERT INTO institution_links VALUES('facility:390111',?,'billing-organization')").run("reporter:irs-990:" + ein);
  value("TotalRevenueCurrentYear", "old", 10, "replaced by a later return");
  value("CYTotalRevenueAmt", "new", 20);
  value("CYTotalExpensesAmt", "new", null);
  value("CYTotalRevenueAmt", "new", 999, "", "000000000");
  value("OccupancyGrp/TotalAmt", "new", 7);
  value("OccupancyGrp/ProgramServicesAmt", "new", 5);
  value("AllOtherExpensesGrp/TotalAmt", "new", 3);
  value("Form990PartVIISectionAGrp/TotalAmt", "new", 4);
  return { prepare(query: string) {
    const select = <T>(args: unknown[]) => Promise.resolve({ results: sql.prepare(query).all(...args as never[]) as T[] });
    return { all: <T>() => select<T>([]), bind: (...args: unknown[]) => ({ all: <T>() => select<T>(args) }) };
  } };
}
const ask = (path: string, method = "GET") => serveCommonsApi(new Request(origin + "/api/data/v1/drawings/" + path, { method }), { VALLEY_DATA_DB: fixture() }, origin);

test("one filer's returns come with totals, lines and parts, and nobody else's", async () => {
  const response = await ask("finances/" + ein);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control")!, /^public/);
  const body = await response.json() as { who: { name: string }; sites: string[][]; returns: { id: string; replaced: number; marked: number | null; v: object; lines: object; more: object }[] };
  assert.equal(body.who.name, "University of Pennsylvania");
  assert.equal(body.sites[0]![0], "Hospital of the University of Pennsylvania");
  const [old, latest] = ["old", "new"].map((id) => body.returns.find((r) => r.id === id)!);
  assert.deepEqual([old!.replaced, old!.v, old!.marked], [1, { revenue: 10 }, null]);
  assert.deepEqual(latest!.v, { revenue: 20, expenses: null }, "a blank stays blank");
  assert.deepEqual(latest!.lines, { "OccupancyGrp/TotalAmt": 7, "AllOtherExpensesGrp/TotalAmt": 3 }, "pay of named people is not a line of the form");
  assert.deepEqual(latest!.more, { "AllOtherExpensesGrp/TotalAmt": 3 });
});

test("an address with no drawing is not found and is not kept", async () => {
  for (const path of ["finances", "finances/000000000", `finances/${ein}/more`, "finances/constructor", "nothing/1"]) {
    const response = await ask(path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("cache-control"), "no-store", path);
  }
  const head = await ask("finances/" + ein, "HEAD");
  assert.deepEqual([head.status, await head.text()], [200, ""]);
});

test("a drawing's style stays inside it", () => {
  assert.equal(held(":root{--a:1}body{margin:0}.x,h2 b{top:0}html.k-beside body{right:0}@media print{p{top:0}}@keyframes in{from{top:0}}").replace(/\s+/g, ""),
    ".drawing{--a:1}.drawing{margin:0}.drawing.x,.drawingh2b{top:0}html.k-besidebody{right:0}@mediaprint{.drawingp{top:0}}@keyframesin{from{top:0}}");
});

test("every file a drawing needs is served beside the site's own", async () => {
  const version = "11111111-2222-3333-4444-555555555555";
  const made = await buildDrawings() as { name: string; source: string | Uint8Array }[];
  for (const name of drawings()) assert.ok(made.some((f) => f.name === `drawing-${name}.js`));
  for (const { name, source } of made) {
    assert.ok(source.length > 0, name);
    const url = new URL(origin + directoryAssetPath(name, version));
    const response = await serveDirectoryAsset(new Request(url), url, { fetch: async () => new Response("x") }, version);
    assert.equal(response?.status, 200, name + " is in directoryAssets");
    if (name.endsWith(".css")) for (const [, file] of String(source).matchAll(/url\(["']?([^"')]+)/g)) if (!file!.startsWith("data:")) assert.ok(made.some((f) => f.name === file), `${name} asks for ${file}`);
  }
});

test("the filers' names match the names file", () => {
  execFileSync(process.execPath, ["scripts/drawings/filers.mjs", "--check"]);
  const { filers } = JSON.parse(readFileSync("drawings/finances/filers.json", "utf8")) as { filers: object };
  const status = JSON.parse(readFileSync("scripts/regional-data/irs-990/hospital-return-status.json", "utf8")) as { filers: { ein: string }[] }[];
  for (const { ein } of status.flatMap((r) => r.filers)) assert.ok(Object.hasOwn(filers, ein), ein);
});
