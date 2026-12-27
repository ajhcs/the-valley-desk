import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import { parseAst } from "vite";
import { buildGraphics } from "../scripts/graphics/build.mjs";

/** Strings a reader would see with their template code intact: "${name}" outside a template. */
function raw(source: string, name: string) {
  const found: string[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    const text = node.type === "Literal" ? node.value : node.type === "TemplateElement" ? node.value.cooked : "";
    if (typeof text === "string" && text.includes("${")) found.push(name + ": " + text.slice(Math.max(0, text.indexOf("${") - 40), text.indexOf("${") + 40));
    Object.values(node).forEach(walk);
  };
  walk(parseAst(source));
  return found;
}

test("no graphic shows its template code, in source or in the built files", async () => {
  assert.equal(raw('const x = `a ${b ? "c ${d} e" : ""}`;', "x.js").length, 1);
  assert.equal(raw("const x = `a ${b ? `c ${d} e` : \"\"}`;", "x.js").length, 0);
  const sources: string[] = [];
  const read = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) read(path);
      else if (/\.m?js$/.test(entry.name) && entry.name !== "d3.min.js") sources.push(...raw(readFileSync(path, "utf8"), path));
      else if (/\.html$/.test(entry.name) || (/\.json$/.test(entry.name) && !/^(edition|original|review|queries)\.json$/.test(entry.name))) {
        if (readFileSync(path, "utf8").includes("${")) sources.push(path);
      }
    }
  };
  read("graphics");
  assert.deepEqual(sources, []);
  const built: string[] = [];
  for (const { name, source } of await buildGraphics()) {
    if (/\/d3-[\d.]+\.js$/.test(name)) continue;
    if (name.endsWith(".js")) built.push(...raw(source, name));
    else if (source.includes("${")) built.push(name);
  }
  assert.deepEqual(built, []);
});

test("the system comparison explains its counting in finished sentences", () => {
  const bundle = buildSync({
    stdin: { contents: 'export * from "./graphics/system-prices/notes.js"; export { KINDS } from "./graphics/system-prices/data.js";', resolveDir: process.cwd() },
    alias: { "names:data": "./drawings/names/names.json" }, format: "cjs", bundle: true, write: false, target: "es2022",
  });
  const module = { exports: {} as any };
  runInNewContext(bundle.outputFiles[0]!.text, { module, URL, location: { href: "https://example.org/" }, addEventListener() {}, window: { addEventListener() {} },
    document: { documentElement: { dataset: {} }, querySelector() {}, body: { insertAdjacentHTML() {} } } });
  const { counted, KINDS } = module.exports;
  const pair = { a: "penn-medicine", b: "temple-health", view: "pair" };
  for (const kind of Object.keys(KINDS)) for (const view of ["pair", "all"]) {
    const text: string = counted({ ...pair, kind, view }, KINDS[kind]).join(" ");
    assert.doesNotMatch(text, /\$\{|undefined|null|\s{2}|\.[A-Z]/, kind);
    assert.equal(/307 of their 382/.test(text), kind === "commercial" && view === "pair");
    assert.equal(/Named plans with no stated type are left out/.test(text), kind === "commercial");
  }
  assert.match(counted({ ...pair, kind: "commercial" }, KINDS.commercial)[1],
    /different sets of plans\. Named plans .* for 75\. Military, VA and other federal programs/);
  // The order of the two systems does not matter. Another pair gets the rule without these counts.
  assert.match(counted({ kind: "commercial", a: pair.b, b: pair.a, view: "pair" }, KINDS.commercial)[1], /named plans for 75\./);
  assert.doesNotMatch(counted({ ...pair, kind: "commercial", b: "main-line-health" }, KINDS.commercial)[1], /307/);
});
