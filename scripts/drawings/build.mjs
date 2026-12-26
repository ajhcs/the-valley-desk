// Each folder of drawings/ with a main.js becomes one script and one stylesheet: drawing-NAME.js and drawing-NAME.css, with the shared parts inside.
// The stylesheet is held to .drawing, so it cannot change the page around it. Used by vite.config.ts; `node scripts/drawings/build.mjs OUT` writes the files to look at.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import esbuild from "esbuild";
import postcss from "postcss";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../drawings");
export const drawings = () => readdirSync(root).filter((n) => existsSync(join(root, n, "main.js"))).sort();
const SHARED = ["base.css", "icons.css", "corner.css", "evidence.css"];

/** .drawing before every selector. :root is the drawing itself; a rule for html is about the whole page and stays as it is. */
export function held(css) {
  const tree = postcss.parse(css);
  tree.walkRules((rule) => {
    if (rule.parent?.type === "atrule" && /keyframes$/.test(rule.parent.name)) return;
    rule.selectors = rule.selectors.map((s) => (/^html\b/.test(s) ? s : /^(:root|body|#app)\b/.test(s) ? s.replace(/^(:root|body|#app)/, ".drawing") : `.drawing ${s}`));
  });
  return tree.toString();
}
/** A removable study's site label must never become a static search alias.
 * The published drawings resolve by stable ID or name, never by the source key. */
export function publishedSpellings(entity) {
  return entity.spellings.filter(alias => !alias.in.startsWith("directory.study_sites"))
    .map(({ text, rows }) => ({ text, rows, in: "" }));
}

/** The entries of the names file a drawing asks for, and every entry those lead to. */
async function namesFor(name) {
  const at = join(root, name, "names.mjs"); if (!existsSync(at)) return null;
  const all = JSON.parse(readFileSync(join(root, "names/names.json"), "utf8")), byId = new Map(all.entities.map((e) => [e.id, e])), { pick } = await import(pathToFileURL(at).href), want = pick(all.entities).map((e) => e.id), kept = new Map();
  while (want.length) { const e = byId.get(want.pop()); if (!e || kept.has(e.id)) continue; kept.set(e.id, { ...e, spellings: publishedSpellings(e) }); want.push(...(e.relations ?? []).map((r) => r.to), ...(e.stands_for ? [e.stands_for] : [])); }
  return { ...all, about: undefined, entities: all.entities.filter((e) => kept.has(e.id)).map((e) => kept.get(e.id)) };
}
/** Files of NAME/map that a drawing asks for by itself: [{ key, name, source }]. The name holds a mark of the contents, so a browser can keep each for good, through new versions of the site. */
function filesFor(name) {
  const at = join(root, name, "map"); if (!existsSync(at)) return [];
  return readdirSync(at).filter((f) => f.endsWith(".json")).sort().map((f) => { const source = readFileSync(join(at, f), "utf8"), key = f.slice(0, -5); return { key, name: `${name}-${key}.${createHash("sha256").update(source).digest("hex").slice(0, 8)}.json`, source }; });
}
/** [{ name, source }] for every file the drawings need beside the site's own. */
export async function buildDrawings(only = drawings()) {
  const out = [];
  for (const name of only) {
    const files = filesFor(name); out.push(...files.map(({ name, source }) => ({ name, source })));
    const js = await esbuild.build({ entryPoints: [join(root, name, "main.js")], bundle: true, minify: true, write: false, format: "iife", target: "es2022", legalComments: "none", charset: "utf8",
      plugins: [{ name: "names", setup(b) { b.onResolve({ filter: /^names:data$/ }, () => ({ path: name, namespace: "names" })); b.onLoad({ filter: /.*/, namespace: "names" }, async () => ({ contents: JSON.stringify(await namesFor(name)), loader: "json" })); } },
        { name: "files", setup(b) { b.onResolve({ filter: /^files:data$/ }, () => ({ path: name, namespace: "files" })); b.onLoad({ filter: /.*/, namespace: "files" }, () => ({ contents: JSON.stringify(Object.fromEntries(files.map((f) => [f.key, f.name]))), loader: "json" })); } }] });
    out.push({ name: `drawing-${name}.js`, source: js.outputFiles[0].text });
    const css = [...SHARED.map((f) => join(root, "shared", f)), join(root, name, "style.css")].map((f) => held(readFileSync(f, "utf8"))).join("\n");
    out.push({ name: `drawing-${name}.css`, source: (await esbuild.transform(css, { loader: "css", minify: true, charset: "utf8", target: ["chrome123", "safari17.5", "firefox121"] })).code });
  }
  for (const w of [400, 500, 600]) out.push({ name: `desk-plex-${w}.woff2`, source: readFileSync(join(root, `shared/fonts/ibm-plex-sans-latin-${w}-normal.woff2`)) });
  return out;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const to = process.argv[2]; if (!to) throw new Error("Say where the files go."); mkdirSync(to, { recursive: true });
  for (const f of await buildDrawings()) { writeFileSync(join(to, f.name), f.source); console.log(f.name, f.source.length); }
}
