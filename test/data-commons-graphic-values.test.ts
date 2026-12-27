import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import { buildGraphics } from "../scripts/graphics/build.mjs";

// Exercise the gallery's own edition reader and models, with only the page shell and network replaced.
function graphicModel(graphic: string, file: string, review?: {
  hashes: Record<string, string>, fetch: (path: string) => Promise<Response>
}) {
  const date = "2026-12-24";
  const bundle = buildSync({
    stdin: { contents: `export { mount } from "./graphics/shared/page.js"; export * from "./graphics/${graphic}/${file}.js";`, resolveDir: process.cwd() },
    alias: { "names:data": "./drawings/names/names.json" },
    format: "cjs", bundle: true, write: false, target: "es2022",
  });
  const module = { exports: {} as Record<string, any> };
  runInNewContext(bundle.outputFiles[0]!.text, {
    module, URL, crypto, TextDecoder, history: { replaceState() {} }, location: { href: "https://example.org/" }, addEventListener() {}, window: { addEventListener() {} },
    document: { documentElement: { dataset: {} }, querySelector() {}, body: { insertAdjacentHTML() {} } },
    fetch: async (path: string) => {
      if (review) return review.fetch(path);
      assert.equal(path, `/graphic-resources/${date}/${graphic}/edition.json`);
      return new Response(readFileSync(`graphics/${graphic}/edition.json`, "utf8"));
    },
  });
  module.exports.mount({ graphic, date, parts: {}, template: "", hashes: review?.hashes });
  return module.exports;
}

test("the price comparison and lazy plan lookup reject earlier tables even when their edition dates agree", async () => {
  const files = new Map<string, string>();
  for (const f of await buildGraphics(["system-prices", "insurance-files", "drug-prices"])) files.set("/" + f.name, f.source);
  const resource = "/graphic-resources/2026-12-24/";
  const read = (key: string) => JSON.parse(files.get(resource + key)!);
  const slug = "system-prices", manifest = read(slug + "/manifest.json");
  const hashes = Object.fromEntries(manifest.files.map((x: any) => [x.path.split("/").at(-2), x.sha256]));
  const old = new Set(["system-prices", "pricing"]), visited: string[] = [];
  const model = () => graphicModel(slug, "data", { hashes, fetch: async path => {
    assert.match(path, /-review-2026-12-27\.json$/);
    const id = path.split("/").at(-2)!;
    visited.push(id);
    return new Response(files.get(old.has(id) ? path.replace("-12-27", "-12-26") : path)!);
  } });
  await assert.rejects(model().load(), /different review/);
  old.delete(slug);
  const m = model();
  await m.load();
  const { n, lowA, lowB, same } = m.pair("penn-medicine", "temple-health", "commercial");
  assert.deepEqual({ n, lowA, lowB, same }, { n: 382, lowA: 182, lowB: 200, same: 0 });
  const commercial = m.pair("penn-medicine", "temple-health", "commercial");
  const pooled = m.pair("penn-medicine", "temple-health", "pooled");
  assert.deepEqual([pooled.n, pooled.lowA, pooled.lowB, pooled.same, pooled.dep], [382, 191, 191, 0, 263]);
  const sides = new Map(commercial.rows.map((r: any) => [r.id, r.side]));
  assert.ok(pooled.rows.every((r: any) => sides.has(r.id)));
  assert.equal(pooled.rows.filter((r: any) => sides.get(r.id) !== r.side).length, 59);
  assert.deepEqual(visited, [slug, slug]);
  const keys = m.systems.get("temple-health").lists.map((x: {file: string}) => x.file);
  const plans = () => m.plansOf("J1836", "commercial", keys);
  await assert.rejects(plans(), /different review/);
  old.clear();
  const selected = await plans();
  assert.ok(selected.length > 0 && !selected.some((p: any) => p.plan === "VACCN"));
  assert.deepEqual(visited, [slug, slug, "pricing", "pricing"]);
  const all = await m.plansOf("J9299", "pooled", [...m.systems.get("penn-medicine").lists, ...m.systems.get("temple-health").lists].map(x => x.file));
  assert.ok(all.some((p: any) => p.line === "unknown") && !all.some((p: any) => p.plan === "VACCN"));
  const rows = read("pricing/plans-review-2026-12-27.json").tables.lines.rows;
  assert.equal(rows.length, 2093);
  assert.ok(!rows.some((x: any) => x[2] === "VACCN"));
  const embassy = rows.filter((x: any) => x[1]?.startsWith("PGM - Embassy"));
  assert.equal(embassy.filter((x: any) => x[1] === "PGM - Embassy of the United Emirates/IPC").length, 4);
  assert.equal(embassy.filter((x: any) => x[1] === "PGM - Embassy of Qatar").length, 4);
  assert.ok(embassy.every((x: any) => x[3] === "commercial_other" && x[5] === null));
  const filed = read("insurance-files/edition-review-2026-12-27.json").tables.filed.rows;
  assert.equal(filed.length, 923);
  assert.equal(rows.filter((x: any) => x[3] === "unknown").length, 486);
  const line = (payer: RegExp, plan: RegExp) => [...new Set(rows.filter((x: any) => payer.test(x[1]) && plan.test(x[2])).map((x: any) => x[3]))];
  assert.deepEqual(line(/^(Community|City of Philadelphia) Behavioral Health$/i, /./), ["medicaid"]);
  assert.deepEqual(line(/^BLUE (CROSS|SHIELD) - /, /^INDEPENDENCE BLUE CROSS HMO\/PPO$/), ["unknown"]);
  assert.deepEqual(line(/^(Inspira Life|Jefferson Health Partners)$/, /^Comm/), ["commercial_other"]);
  assert.deepEqual(line(/WTC/, /./), []);
  assert.deepEqual(line(/./, /PPACA|Indem_Trad|Traditional|^State Benefit Plan$/), ["commercial_other"]);
  assert.deepEqual(line(/^Todays Option$/, /./), ["medicare"]);
  const grouped = (key: string) => new Set(m.systems.get(key).lists.map((x: any) => x.file));
  const priced = [grouped("penn-medicine"), grouped("temple-health")];
  const by = commercial.rows.map((r: any) => priced.map(set => {
    const names = rows.filter((x: any) => set.has(x[0]) && x[3] === "commercial_other" && x[6].split("|").some((p: string) => p.startsWith(r.id + ":")));
    return [...new Set(names.map((x: any) => x[1] === "Aggregate of reported contracts" ? "grouped" : "named"))].join("+");
  }).join());
  // The graphic states how many comparisons rest on grouped filings.
  assert.deepEqual(["grouped,grouped", "named,named"].map(x => by.filter((y: string) => y === x).length), [307, 75]);
  const page = readFileSync("graphics/system-prices/notes.js", "utf8");
  assert.match(page, /grouped rates for 307 of their 382 shared drugs and named plans for 75/);
  assert.ok(rows.some((x: any) => x[2] === "Cigna HealthSpring" && x[3] === "unknown" && x[5] === null));
  assert.ok(!filed.some((x: any) => x[4] === "Cigna HealthSpring" || x[4] === "Worker's Comp" || x[4] === "Aetna Automobile Network"));
  const shared = (line: string) => {
    const groups = (ccn: string) => new Set<string>(filed.filter((x: any) => x[0] === ccn && x[1] === line && x[2]).map((x: any) => x[2]));
    return [...groups("390111")].filter(id => ["390027", "390174", "310014"].every(ccn => groups(ccn).has(id))).sort();
  };
  assert.deepEqual(shared("medicare_advantage"), ["aetna", "centene", "horizon", "humana"]);
  assert.deepEqual(shared("commercial"), []);
  assert.deepEqual(shared("medicaid"), []);
  assert.ok(!filed.some((x: any) => x[4] === "VACCN" || x[3]?.startsWith("PGM - Embassy")));
  assert.ok(filed.some((x: any) => x[2] === "unitedhealthcare" && x[1] === "commercial"));
  const hospital = graphicModel("drug-prices", "data", {
    hashes: Object.fromEntries(read("drug-prices/manifest.json").files.map((x: any) => [x.path.split("/").at(-2), x.sha256])),
    fetch: async path => new Response(files.get(path)!),
  });
  await hospital.load();
  assert.equal(hospital.INS.length, 34);
  for (const id of ["humana", "amerihealth", "oscar"]) assert.ok(!hospital.KINDS["plan-" + id + "-commercial"]);
  const base = hospital.at.get(hospital.HUP), kind = "negotiated_other";
  for (const [special, expected] of [[false, [26, 16, 0, 4]], [true, [189, 2, 0, 1]]] as const) {
    const set = hospital.H.filter((o: any) => o !== base && o.special === special);
    const drugs = hospital.basket(set, base, kind);
    const mid = set.map((o: any) => hospital.against(o, base, kind, drugs).mid).filter((x: number | null) => x !== null);
    assert.deepEqual([drugs.size, ...[-1, 0, 1].map(sign => mid.filter((x: number) => Math.sign(x) === sign).length)], expected);
  }
});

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
