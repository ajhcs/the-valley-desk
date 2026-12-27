// Compile one entry per drawing, sharing JS between pages. Only the selected
// drawing's data and presentation load. Source SQL and editorial files stay out.
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve, relative } from "node:path";
import esbuild from "esbuild";
import { addChanges, affected, changes, checksums, date as reviewed, priceFiles } from "./price-review.mjs";
import { publishedSpellings } from "../drawings/build.mjs";

const graphics = fileURLToPath(new URL("../../graphics", import.meta.url));
const shared = join(graphics, "shared");
const read = (...p) => readFileSync(join(...p), "utf8");
const sha = text => createHash("sha256").update(text).digest("hex");
const safe = /^[a-z0-9][a-z0-9-]*$/;
const { edition: version } = JSON.parse(read(graphics, "edition.json"));
if (!/^\d{4}-\d{2}-\d{2}$/.test(version) || !new Date(version).toISOString().startsWith(version)) throw new Error("Invalid edition date");
const prefix = "graphic-resources/" + version + "/";
const assets = "graphic-assets/" + version + "/";
const chartCss = path => esbuild.transformSync(read(path), { loader: "css", minify: true, legalComments: "none" }).code;
function tables(slug) {
  const folder = join(graphics, slug);
  const spec = read(folder, "queries.json");
  const queries = JSON.parse(spec);
  const extras = Object.fromEntries(Object.entries(queries).filter(([, q]) => q.file).map(([n, q]) => [n, q.file]));
  const files = [...new Set(["edition", ...Object.values(extras)])].map(file => {
    if (!safe.test(file)) throw new Error("Invalid partition " + file);
    const source = read(folder, file + ".json");
    const pack = JSON.parse(source);
    if (pack.edition !== version || pack.graphic !== slug || pack.query_sha256 !== sha(spec)) {
      throw new Error(slug + ": check this edition against its query definitions");
    }
    const wanted = Object.keys(queries).filter(key => (extras[key] ?? "edition") === file);
    if (wanted.length !== Object.keys(pack.tables).length || !wanted.every(key => Object.hasOwn(pack.tables, key))) {
      throw new Error(slug + ": check tables for " + file);
    }
    if (!wanted.length) throw new Error(slug + ": empty edition");
    for (const name of wanted) {
      if (!queries[name].records) continue;
      if (queries[name].records !== name || !safe.test(name)) throw new Error("Invalid record name");
      const raw = read(folder, name + ".json");
      const { columns, rows } = pack.tables[name];
      const records = rows.map(row => Object.fromEntries(columns.map((key, i) => [key, row[i]])));
      if (!records.length || sha(raw) !== queries[name].sha256 || JSON.stringify(records) !== JSON.stringify(JSON.parse(raw))) {
        throw new Error(slug + ": reviewed records changed");
      }
    }
    const key = slug === "pricing" && file === "edition" ? "plans" : file;
    const name = prefix + slug + "/" + key + ".json";
    return file === "edition" ? priceFiles(slug, name, source) : { name, source };
  });
  return { files, extras };
}

function bootstrap(slug) {
  const dir = join(graphics, slug);
  const { extras, files } = tables(slug);
  const template = read(dir, "body.html");
  if (/<(?:script|iframe|object|link|base|style)\b|\son\w+\s*=|javascript:/i.test(template)) {
    throw new Error("Unexpected markup in " + slug);
  }
  const select = existsSync(join(dir, "select.js"));
  const settings = JSON.stringify({ graphic: slug, template, parts: extras, date: version, hashes: checksums(slug) });
  const setup = [
    'import { mount } from "../shared/page.js";',
    select ? 'import { select } from "./select.js";' : "",
    "mount({ ..." + settings + (select ? ", select" : "") + " });",
  ].join("\n");
  return { files, setup };
}

// Names and aliases come from the same reviewed roster as the embedded figures.
function nameIndex() {
  const names = JSON.parse(read(graphics, "../drawings/names/names.json"));
  delete names.about;
  for (const entity of names.entities) entity.spellings = publishedSpellings(entity);
  return JSON.stringify(names);
}

export async function buildGraphics(slugs = JSON.parse(read(graphics, "catalog.json")).map(r => r.slug)) {
  const entries = {}, initial = new Map(), out = [];
  const seen = new Set();
  const add = (name, source) => {
    if (seen.has(name)) throw new Error("Duplicate graphic file " + name);
    seen.add(name);
    out.push({ name, source });
  };
  // Only the current tables belong in files. Older bytes and compatibility
  // paths stay separate so a data importer never treats a copy as another table.
  const companions = new Map();
  function publish(file) {
    add(file.name, file.source);
    if (file.history) companions.set("/" + file.name, file);
  }
  for (const slug of slugs) {
    if (!safe.test(slug)) throw new Error("Invalid graphic");
    const dir = join(graphics, slug);
    const { files, setup } = bootstrap(slug);
    for (const file of files) publish(file);
    entries[slug] = "chart:" + slug;
    initial.set(slug, setup);
    add(assets + slug + ".css", chartCss(join(dir, "style.css")));
  }
  if (slugs.some(affected)) {
    for (const file of tables("pricing").files) publish(file);
  }
  // Local shapes and editorial lookups are enumerated individually, never by
  // serving the source directory as a public tree.
  const annotations = {
    "district-deaths": ["places"], "maternity-distance": ["places"],
    "health-estimates": ["places"], "tract-filters": ["names", "water"],
    "where-the-money-goes": ["filed-words"], "research-moves": ["moves"],
  };
  for (const slug of slugs) {
    for (const name of annotations[slug] || []) {
      add(prefix + slug + "/" + name + ".json", read(graphics, slug, name + ".json"));
    }
  }
  for (const file of ["counties", "planning-districts", "tracts-2020"]) {
    add(prefix + "map/" + file + ".geojson", read(shared, "map", file + ".geojson"));
  }
  // Checksums cover all data needed to reproduce the drawing, including
  // on-demand plan, map and year files. No executable queries are served.
  const maps = {
    counties: ["three-counties", "county-priorities", "hospital-distance", "health-estimates", "tract-filters", "maternity-distance"],
    "planning-districts": ["district-deaths", "district-life-expectancy", "causes-of-death", "poverty-and-mortality", "hospital-distance"],
    "tracts-2020": ["health-estimates", "tract-filters"],
  };
  const resources = out.filter(file => file.name.startsWith(prefix)).map(({ name, source }) => {
    const pack = JSON.parse(source);
    const tables = pack.tables && Object.entries(pack.tables).map(([key, value]) => ({
      name: key, columns: value.columns, rows: value.rows.length,
    }));
    return { path: "/" + name, bytes: Buffer.byteLength(source), sha256: sha(source),
      ...(tables && { tables, query_sha256: pack.query_sha256 }) };
  });
  for (const file of companions.values()) {
    for (const prior of file.history) add(prior.name, prior.source);
    // The plain path keeps the bytes it had before this review. A page opened
    // earlier can still load the plan table that matches its opening tables.
    if (file.alias) add(file.alias, file.history.at(-1).source);
  }
  if (slugs.some(affected)) addChanges(add);
  for (const slug of slugs) {
    const base = prefix + slug + "/";
    const files = resources.filter(({ path }) => path.startsWith("/" + base) ||
      (affected(slug) && path.startsWith("/" + prefix + "pricing/")) ||
      Object.entries(maps).some(([name, list]) => list.includes(slug) && path === "/" + prefix + "map/" + name + ".geojson"));
    const prior = files.flatMap(({ path }) => companions.get(path)?.history ?? []);
    const history = prior.map(({ name, source }) => ({
      path: "/" + name, bytes: Buffer.byteLength(source), sha256: sha(source), query_sha256: JSON.parse(source).query_sha256,
    }));
    const aliases = files.flatMap(({ path }) => {
      const { alias, history } = companions.get(path) ?? {};
      return alias ? [{ path: "/" + alias, target: "/" + history.at(-1).name }] : [];
    });
    const manifest = JSON.stringify({
      graphic: slug, edition: version, files,
      ...(history.length && { history }),
      ...(affected(slug) && { reviewed, changes, aliases }),
    }) + "\n";
    add(base + "manifest.json", manifest);
    if (affected(slug)) add(base + "manifest-review-" + reviewed + ".json", manifest);
  }
  const css = ["base", "tokens", "../../drawings/shared/icons", "corner", "evidence", "frame"].map(n => read(shared, n + ".css")).join("\n");
  add(assets + "edition.css", esbuild.transformSync(css, { loader: "css", minify: true }).code);
  const d3 = read(shared, "d3.min.js");
  if (sha(d3) !== "912111098ea99503a6f4967361d2bbdc9dbf58cf9c678c8e27e5b02d1a07f0c1") throw new Error("Unexpected d3@7.9.2 bytes");
  add(assets + "d3-7.9.2.js", "/*\n" + read(shared, "d3-LICENSE") + "*/\n" + d3);
  const output = join(graphics, "_build");
  const compiled = await esbuild.build({
    entryPoints: entries, bundle: true, minify: true, splitting: true, write: false, format: "esm", target: "es2022",
    outdir: output, chunkNames: "shared-[hash]", legalComments: "inline", charset: "utf8", logLevel: "silent",
    plugins: [{
      name: "graphic-entries",
      setup(b) {
        b.onResolve({ filter: /^(chart|initial):/ }, ({path}) => {
          const [ns, name] = path.split(":");
          if (!initial.has(name)) throw new Error("Unknown graphic " + name);
          return { path: name, namespace: ns };
        });
        b.onLoad({ filter: /.*/, namespace: "chart" }, ({ path }) => ({
          contents: 'import "initial:' + path + '"; import "./main.js";', resolveDir: join(graphics, path),
        }));
        b.onLoad({ filter: /.*/, namespace: "initial" }, ({ path }) => ({
          contents: initial.get(path), resolveDir: join(graphics, path),
        }));
        b.onResolve({ filter: /^names:data$/ }, () => ({ path: "roster", namespace: "names" }));
        b.onLoad({ filter: /.*/, namespace: "names" }, () => ({ contents: nameIndex(), loader: "json" }));
      },
    }],
  });
  for (const file of compiled.outputFiles) add(assets + relative(output, file.path), file.text);
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [destination, ...selection] = process.argv.slice(2);
  if (!destination) throw new Error("Supply an output directory.");
  const files = await buildGraphics(selection.length ? selection : undefined);
  for (const { name, source } of files) {
    const file = join(destination, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
  }
  console.log("Compiled", files.length, "files.");
}
