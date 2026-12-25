// Writes drawings/papers/sites.json from the names file. Run it after drawings/names/names.json or drawings/papers/publishers.js changes; --check says whether it would change.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import esbuild from "esbuild";
const at = (p) => fileURLToPath(new URL(`../../drawings/${p}`, import.meta.url)), names = readFileSync(at("names/names.json"), "utf8");
const made = await esbuild.build({ entryPoints: [at("papers/sites.js")], bundle: true, write: false, format: "esm", plugins: [{ name: "names", setup(b) { b.onResolve({ filter: /^names:data$/ }, () => ({ path: "all", namespace: "names" })); b.onLoad({ filter: /.*/, namespace: "names" }, () => ({ contents: names, loader: "json" })); } }] });
const dir = mkdtempSync(join(tmpdir(), "sites-")); writeFileSync(join(dir, "sites.mjs"), made.outputFiles[0].contents);
const { sites } = await import(pathToFileURL(join(dir, "sites.mjs")).href), found = sites(); rmSync(dir, { recursive: true });
const text = JSON.stringify(found).replace(/\],"/g, '],\n"') + "\n", to = at("papers/sites.json");
if (process.argv.includes("--check")) { if (readFileSync(to, "utf8") !== text) { console.error("drawings/papers/sites.json is behind the names file. Run node scripts/drawings/sites.mjs"); process.exit(1); } }
else { writeFileSync(to, text); console.log(`${Object.values(found).flat().length} names of ${Object.keys(found).length} institutions, ${text.length} bytes`); }
