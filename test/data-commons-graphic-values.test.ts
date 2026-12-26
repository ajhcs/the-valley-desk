import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";

// Exercise the gallery's own edition reader and models, with only the page shell and network replaced.
function graphicModel(graphic: string, file: string) {
  const date = "2026-12-24";
  const bundle = buildSync({
    stdin: { contents: `export { mount } from "./graphics/shared/page.js"; export * from "./graphics/${graphic}/${file}.js";`, resolveDir: process.cwd() },
    alias: { "names:data": "./drawings/names/names.json" },
    format: "cjs", bundle: true, write: false, target: "es2022",
  });
  const module = { exports: {} as Record<string, any> };
  runInNewContext(bundle.outputFiles[0]!.text, {
    module, URL, location: { href: "https://example.org/" }, addEventListener() {}, window: { addEventListener() {} },
    document: { documentElement: { dataset: {} }, querySelector() {}, body: { insertAdjacentHTML() {} } },
    fetch: async (path: string) => {
      assert.equal(path, `/graphic-resources/${date}/${graphic}/edition.json`);
      return new Response(readFileSync(`graphics/${graphic}/edition.json`, "utf8"));
    },
  });
  module.exports.mount({ graphic, date, parts: {}, template: "" });
  return module.exports;
}

test("shared pharmacies on January 1, 2018 count distinct pharmacy IDs and reject 19 for 9", async () => {
  const model = graphicModel("shared-pharmacies", "data");
  const { P } = await model.load();
  const end = model.num(model.ASOF);
  const day = model.num("2018-01-01");
  const ids = new Set<string>();
  for (const pharmacy of P.values()) {
    const runs = (id: string) => model.runs(pharmacy.by.get(id), end);
    const { both } = model.history(runs("facility:390027"), runs("facility:390174"));
    if (both.some(([a, b]: number[]) => a! <= day && day < b!)) ids.add(pharmacy.id);
  }
  // The year and number are separate labels. "201819" also contains "9".
  const check = (year: number, count: number) => assert.deepEqual([year, count], [2018, 9]);
  check(new Date(day * model.DAY).getUTCFullYear(), ids.size);
  const extra = new Set(ids);
  for (const key of P.keys()) {
    if (extra.size === 19) break;
    extra.add(key);
  }
  assert.equal(extra.size, 19);
  assert.throws(() => check(2018, extra.size), assert.AssertionError);
});

test("hospital borrowing excludes both university filers, including Penn bonds tagged UPHS", async () => {
  const model = graphicModel("hospital-borrowing", "bonds");
  const { bonds } = await model.load();
  const change = (includeUPHS: boolean) => {
    const selected = bonds.filter((b: { uni: boolean; uphs: boolean }) => !b.uni || (includeUPHS && b.uphs));
    const total = (year: number) => model.period(selected, model.month(year + "-12"), 2).total;
    return total(2024) - total(2017);
  };
  assert.equal(change(false), 74_836_509);
  assert.equal(change(true), -865_948_159);
});
