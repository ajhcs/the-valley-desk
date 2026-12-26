import home from "../../drawings/boundaries/home.json" with { type: "json" };
import { MEASURES, MOST, eligible, method, gapText, opensOn, ratesOf } from "../../drawings/boundaries/people.js";
import { html } from "../ingest/public-directory-ui";
import { cachedProjection } from "../ingest/public-projection-cache";
import type { CommonsDb } from "./commons";

// Neighborhoods: two census tracts either side of a boundary (drawings/boundaries). The map is a set of files; the figures come from here.

const period = "2020-2024", month = 30 * 86400;
const clinics = "regional:hrsa-health-center-sites", offices = "regional:philadelphia-free-food-meal-sites", hospitalPlaces = { nj: "regional:nj-acute-care-facilities", pa: "regional:pa-hospitals-2025" };
const all = async <T>(db: CommonsDb, sql: string, ...args: unknown[]) => (await db.prepare(sql).bind(...args).all<T>()).results;
/** Survey figures change only when a data set is loaded again, so an answer that takes many rows is kept for a month under that release. */
const kept = <T>(db: CommonsDb, name: string, dataset: string, read: () => Promise<T>) => cachedProjection(db.projections, name + "-v3", dataset, async () => (await all<object>(db, "SELECT revision,loaded,row_count FROM datasets WHERE id=?", dataset))[0], read, month);

export async function boundariesDrawing(db: CommonsDb, part?: string, rest?: string): Promise<unknown> {
  if (part === undefined) return base(db);
  if (part === "hospitals" && rest === undefined) return hospitals(db);
  if (Object.hasOwn(MEASURES, part) && (rest === undefined || rest === "ages")) return kept(db, `boundaries-${rest ?? "rates"}`, MEASURES[part]!.dataset, () => rates(db, part, rest === undefined));
  return undefined;
}

type Row = { age: string; g: string; n: number | null; nv: number | null; d: number | null; dv: number | null };
/** One measure in every tract, at the ages the page opens on or at all the others: people affected and people counted, each with its squared margin. Zero estimates bring one margin, not one each. */
async function rates(db: CommonsDb, what: string, first: boolean) {
  const selected = Object.keys(MEASURES[what]!.ages).filter((age) => opensOn(what, age) === first);
  const cells = selected.flatMap((age) => { const { num, den } = MEASURES[what]!.cells(age); return [...new Set([...num, ...den])].map((id) => [age, id, +num.includes(id), +den.includes(id)]); });
  const rows = await all<Row>(db, `WITH cells AS (SELECT json_extract(value,'$[0]') AS age,json_extract(value,'$[1]') AS id,json_extract(value,'$[2]') AS a,json_extract(value,'$[3]') AS b FROM json_each(?)),
      expected AS (SELECT age, sum(a) AS need_n, sum(b) AS need_d FROM cells GROUP BY age),
      found AS (SELECT c.age,substr(o.geo_id,7) AS g,c.a,c.b,CASE WHEN o.value>=0 THEN o.value END AS v,CASE WHEN o.high>=o.low AND o.value>=0 THEN (o.high-o.low)*(o.high-o.low)/4.0 END AS m FROM cells c CROSS JOIN observations o ON o.measure_id=c.id AND o.geo_id>='tract:' AND o.geo_id<'tract;' AND o.period=?)
    SELECT age,g,
      CASE WHEN count(CASE WHEN a THEN v END)=need_n THEN sum(a*v) END AS n,
      CASE WHEN count(CASE WHEN a THEN m END)=need_n THEN sum(CASE WHEN a AND v>0 THEN m ELSE 0 END)+coalesce(max(CASE WHEN a AND v=0 THEN m END),0) END AS nv,
      CASE WHEN count(CASE WHEN b THEN v END)=need_d THEN sum(b*v) END AS d,
      CASE WHEN count(CASE WHEN b THEN m END)=need_d THEN sum(CASE WHEN b AND v>0 THEN m ELSE 0 END)+coalesce(max(CASE WHEN b AND v=0 THEN m END),0) END AS dv
    FROM found JOIN expected USING(age) GROUP BY age,g ORDER BY g`, JSON.stringify(cells), period);
  const ids = [...new Set(rows.map((r) => r.g))], at = new Map(ids.map((id, i) => [id, i])), none = () => ids.map((): number | null => null), ages: Record<string, Record<"n" | "nv" | "d" | "dv", (number | null)[]>> = {};
  for (const age of selected) ages[age] = { n: none(), nv: none(), d: none(), dv: none() };
  for (const r of rows) { const x = ages[r.age]!, i = at.get(r.g)!; x.n[i] = r.n; x.nv[i] = r.nv; x.d[i] = r.d; x.dv[i] = r.dv; }
  return { period, ids, ages };
}

type Site = { id: string; name: string; address: string; city: string; zip: string; county: string; lat: number; lon: number; kind: string };
/** The places a reader sees near a boundary, and the dates and credits of every source. */
async function base(db: CommonsDb) {
  const [sources, sites] = await Promise.all([
    all(db, `SELECT id,citation,notice,loaded,source_updated FROM datasets WHERE id IN (SELECT value FROM json_each(?))`, JSON.stringify([...Object.values(MEASURES).map((m) => m.dataset), clinics, offices, hospitalPlaces.pa])),
    all<Site>(db, `SELECT id,name,address,city,zip,county_fips AS county,lat,lon,'clinic' AS kind FROM places WHERE dataset_id=? AND lat IS NOT NULL
      UNION ALL SELECT id,name,address,city,zip,county_fips,lat,lon,'benefits' FROM places WHERE dataset_id=? AND category='Public Benefits' AND lat IS NOT NULL`, clinics, offices),
  ]);
  return { sources, sites };
}

/** Open hospitals from the unified cards, with the position of their first site in the state lists, or the one checked by hand. */
async function hospitals(db: CommonsDb) {
  const [cards, points, checked] = await Promise.all([
    all<{ id: string; ccn: string | null; name: string; city: string; county: string; sites: string | null }>(db, `SELECT id,json_extract(body,'$.ccn') AS ccn,json_extract(body,'$.name') AS name,json_extract(body,'$.city') AS city,json_extract(body,'$.county_fips') AS county,json_extract(body,'$.sites') AS sites
      FROM commons_entities WHERE generation=(SELECT generation FROM commons_unified_release WHERE id=1) AND kind='hospital' AND json_extract(body,'$.status')='open' ORDER BY id`),
    all<{ dataset: string; id: string; lat: number; lon: number }>(db, "SELECT dataset_id AS dataset,id,lat,lon FROM places WHERE dataset_id IN (?,?) AND lat IS NOT NULL", hospitalPlaces.nj, hospitalPlaces.pa),
    all<{ ccn: string; lat: number | null; lon: number | null }>(db, "SELECT json_extract(fields,'$.ccn') AS ccn,json_extract(fields,'$.latitude') AS lat,json_extract(fields,'$.longitude') AS lon FROM commons_records WHERE source_id='hospital-map-positions'"),
  ]);
  const at = new Map(points.map((p) => [`${p.dataset === hospitalPlaces.nj ? "nj" : "pa"}:${p.id}`, p])), byHand = new Map(checked.filter((p) => p.lat !== null).map((p) => [p.ccn, p]));
  return { hospitals: cards.flatMap(({ ccn, sites, ...h }) => {
    const p = (JSON.parse(sites ?? "[]") as { site_id: string }[]).map((s) => at.get(s.site_id)).find(Boolean) ?? byHand.get(ccn ?? "");
    return p ? [{ ...h, lat: p.lat!, lon: p.lon! }] : [];
  }) };
}

/** The pairs the drawing opens on, worked out by the drawing's own rules from two cells of the poverty table. */
const opening = (db: CommonsDb) => kept(db, "boundaries-opening-full-lines", MEASURES.poverty!.dataset, async () => {
  const [num, den] = [MEASURES.poverty!.cells("all").num[0]!, MEASURES.poverty!.cells("all").den[0]!];
  const rows = await all<{ g: string; n: number | null; nv: number | null; d: number | null; dv: number | null }>(db, `SELECT substr(a.geo_id,7) AS g,a.value AS n,CASE WHEN a.high>=a.low THEN (a.high-a.low)*(a.high-a.low)/4.0 END AS nv,b.value AS d,CASE WHEN b.high>=b.low THEN (b.high-b.low)*(b.high-b.low)/4.0 END AS dv
    FROM json_each(?) t CROSS JOIN observations a ON a.measure_id=? AND a.geo_id='tract:'||t.value AND a.period=? CROSS JOIN observations b ON b.measure_id=? AND b.geo_id=a.geo_id AND b.period=a.period`, JSON.stringify(home.tracts.map((t) => t[0])), num, period, den);
  const by = new Map(rows.map((r) => [r.g, r])), list = (k: "n" | "nv" | "d" | "dv") => home.tracts.map(([id]) => by.get(id!)?.[k] ?? null), county = (i: number) => home.tracts[i]![0]!.slice(0, 5);
  const borders = (home.pairs as [number, number, string][]).map(([a, b, name]) => ({ a, b, name, key: [home.tracts[a]![0], home.tracts[b]![0]].sort().join("-"), ca: county(a), cb: county(b), kind: "road", miles: 1, apart: false }));
  const ranked = eligible(ratesOf({ n: list("n"), nv: list("nv"), d: list("d"), dv: list("dv") }, home.tracts.map(([id]) => id!)), borders, "42101", "road");
  return { margins: ranked.length ? method(ranked[0]!.H) : "", of: ranked.length, pairs: ranked.slice(0, MOST).map((x) => ({ rank: x.rank, tied: x.tied, name: x.b.name, gap: gapText(x), m: x.m!, sides: ([[x.hi, x.H], [x.lo, x.L]] as const).map(([i, r]) => ({ id: home.tracts[i]![0]!, town: home.tracts[i]![1]!, p: r.p!, moe: r.moe!, n: r.n!, d: r.d! })) })) };
});
const tract = (id: string) => `${Number(id.slice(5, 9))}${id.slice(9) === "00" ? "" : `.${id.slice(9)}`}`, one = (v: number) => v.toFixed(1), whole = (v: number) => v.toLocaleString("en-US");
/** /discover/data?view=neighborhoods. The table stands until the drawing is ready, and stays where it cannot be. */
export async function neighborhoodsView(db: CommonsDb, api: string) {
  const title = "Poverty across a tract boundary in Philadelphia", { margins, of, pairs } = await opening(db);
  const side = (s: (typeof pairs)[number]["sides"][number]) => `<td>${html(s.town)}, tract ${tract(s.id)}</td><td class="num">${one(s.p)}% ±${one(s.moe)}</td><td class="num">${whole(s.n)} of ${whole(s.d)}</td>`;
  return { status: 200, title, content: `<div class="drawing" data-drawing="boundaries" data-from="${html(api)}/drawings/boundaries">
    <h1>${title}</h1>
    <div class="table-scroll" tabindex="0" role="region" aria-label="Selected examples"><table class="data-table is-compact">
      <caption>${pairs.length} selected examples from ${whole(of)} qualifying road pairs touching Philadelphia, ACS 2020–24. People are estimated populations. ${margins ? margins + ". " : ""}The 90% margins apply to individual comparisons. Ranks describe unrounded estimates.</caption>
      <thead><tr><th scope="col">Rank</th><th scope="col">Boundary</th><th scope="col" class="num">Gap, percentage points</th><th scope="col">Higher side</th><th scope="col" class="num">In poverty</th><th scope="col" class="num">People</th><th scope="col">Lower side</th><th scope="col" class="num">In poverty</th><th scope="col" class="num">People</th></tr></thead>
      <tbody>${pairs.map((x) => `<tr><td>${x.rank}${x.tied ? ", tied" : ""}</td><th scope="row">${html(x.name || "Unnamed road")}</th><td class="num">${html(x.gap)} ±${one(x.m)}</td>${x.sides.map(side).join("")}</tr>`).join("")}</tbody></table></div></div>` };
}
