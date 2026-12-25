// Writes drawings/finances/filers.json from the names file. Run it after drawings/names/names.json changes; --check says whether it would change.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import esbuild from "esbuild";
const at = (p) => fileURLToPath(new URL(`../../drawings/${p}`, import.meta.url)), names = readFileSync(at("names/names.json"), "utf8");
const made = await esbuild.build({ entryPoints: [at("finances/who.js")], bundle: true, write: false, format: "esm", plugins: [{ name: "names", setup(b) { b.onResolve({ filter: /^names:data$/ }, () => ({ path: "all", namespace: "names" })); b.onLoad({ filter: /.*/, namespace: "names" }, () => ({ contents: names, loader: "json" })); } }] });
const dir = mkdtempSync(join(tmpdir(), "filers-")); writeFileSync(join(dir, "who.mjs"), made.outputFiles[0].contents);
const who = await import(pathToFileURL(join(dir, "who.mjs")).href), { entities } = JSON.parse(names); rmSync(dir, { recursive: true });
const text = JSON.stringify({ filers: who.filers(entities), places: who.places(entities) }, null, 1) + "\n", to = at("finances/filers.json");
if (process.argv.includes("--check")) { if (readFileSync(to, "utf8") !== text) { console.error("drawings/finances/filers.json is behind the names file. Run node scripts/drawings/filers.mjs"); process.exit(1); } }
else { writeFileSync(to, text); console.log(`${Object.keys(who.filers(entities)).length} filers, ${text.length} bytes`); }
