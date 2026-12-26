// Philadelphia's yearly building energy reports for hospital sites: one place for joins, names, the checks each report must pass, and the arithmetic.
import { q } from "../shared/page.js";
import { show, short, former } from "../shared/names.js";

/** Metric tons = billion Btu × kg per million Btu. Gas, steam and oil are counted the same in every year. */
export const FUELS = { e: { name: "Electricity", color: "var(--cat-1)" }, g: { name: "Gas", color: "var(--cat-2)", kg: 53.11 }, s: { name: "Steam", color: "var(--cat-3)", kg: 66.4 }, o: { name: "Oil", color: "var(--cat-4)", kg: 74.2 } };
export const KEYS = Object.keys(FUELS), YEARS = [2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024];
// Figures for electricity that the reports of each year were worked out with, found from the reports themselves. Used only to tell whether a report's fuels explain its emissions.
const FIGURES = { 2014: [133.87], 2015: [133.87], 2016: [114.68, 110.93], 2017: [110.93], 2018: [101.31], 2019: [101.31, 95.71], 2020: [95.71, 92.85], 2021: [92.85, 87.12], 2022: [87.12, 89.87], 2023: [87.77, 89.87, 79.65], 2024: [79.65, 87.77] };
// Filed again under a new property number for the same city property account or address.
const SAME = { 3971353: 20658976, 3959476: 29295658, 3584304: 36990268, 16375858: 36990268, 2492942: 26708335, 21529135: 26708335, 3997483: 69679993, 3782770: 41101992, 3884114: 5075386, 3788324: 5763567, 1066282: 19585124, 3892172: 56095592, 3892164: 56095592, 3877421: 4455534 };
const WHO = {
  1328441: "chop", 2848103: "hospital-of-the-university-of-pennsylvania", 2848414: "perelman-center", 2561862: "pennsylvania-hospital", 3762393: "jefferson-einstein-philadelphia", 3890837: "temple-jeanes", 69679993: "temple-university-hospital",
  2867268: "penn-presbyterian", 3760930: "st-christophers-hospital", 5763567: "jefferson-torresdale", 4470406: "temple-chestnut-hill", 3656490: "jefferson-methodist", 26708335: "hup-cedar", 36990268: "temple-episcopal", 56095592: "temple-women-families",
  29295658: "shriners-childrens-philadelphia", 41101992: "roxborough", 3117180: "penn-rehab-rittenhouse", 5075386: "jefferson-frankford", 20658976: "moss-magee-center-city", 3668944: "kindred-philadelphia", 19585124: "philadelphia-va-medical-center",
  3685966: "friends", 3774255: "fairmount", 3788596: "hahnemann", 3824648: "nazareth", 3668258: "girard-wellness", 3668849: "st-josephs-hospital", 4455534: "belmont",
};
// HUP reports as two properties, the older buildings and the Pavilion, so it can be read as one hospital or as either part.
export const WHOLE = "hup", OLDER = "2848103", PAVILION = "26661143", PARTS = [OLDER, PAVILION];
// One building or part of a hospital, which the names system does not hold: [full, short].
const BUILDING = {
  2848103: ["Hospital of the University of Pennsylvania without its Pavilion", "HUP without Pavilion"], hup: ["Hospital of the University of Pennsylvania with its Pavilion", "HUP with Pavilion"], 26661143: ["HUP Pavilion", "HUP Pavilion"], 70175892: ["Jefferson Center City: Curtis, Main and Thompson buildings", "Jefferson, 3 buildings"], 3641686: ["Jefferson Center City: 900 Walnut Street", "900 Walnut, Jefferson"], 3641702: ["Jefferson Center City: Foerderer Pavilion", "Foerderer, Jefferson"],
  3635906: ["Jefferson Center City: Main Building", "Main, Jefferson"], 3632497: ["Jefferson Center City: Thompson Building", "Thompson, Jefferson"], 3635424: ["Jefferson Center City: Gibbon Building", "Gibbon, Jefferson"], 3969865: ["Temple University Hospital: Boyer Pavilion", "Boyer, Temple"],
};
const WHY = { none: "no report", blank: "electricity not reported", wrong: "a fuel amount is far too large", unlisted: "listed fuels do not explain the emissions" };

export async function load() {
  const [rows, [source]] = await Promise.all([q("reports"), q("source")]), filed = read(rows), tally = new Map(YEARS.map((y) => [y, new Map()]));
  for (const s of filed.values()) for (const x of s.years.values()) if (x.state === "good") { const n = tally.get(x.year); n.set(x.fig, (n.get(x.fig) ?? 0) + 1); }
  /** The electricity figure that the most reports for a year were worked out with: { fig, count, of }. */
  const usual = new Map([...tally].map(([y, n]) => { const [fig, count] = [...n].sort((a, b) => b[1] - a[1])[0]; return [y, { fig, count, of: [...n.values()].reduce((a, b) => a + b, 0) }]; }));
  const same = new Map([...filed].map(([id, s]) => [id, { ...s, recounted: true, years: new Map([...s.years].map(([y, x]) => { if (x.state !== "good") return [y, x]; const fig = usual.get(y).fig; if (x.fig === fig) return [y, x]; return [y, { ...x, kg: fig, fig, tons: x.e * fig + others(x) }]; })) }]));
  for (const m of [filed, same]) m.set(WHOLE, together(m.get(OLDER), m.get(PAVILION)));
  return { filed, same, usual, source };
}
const others = (x) => x.g * FUELS.g.kg + x.s * FUELS.s.kg + x.o * FUELS.o.kg;
/** The years before 2015 link to the city's whole file; its address takes a filter, so the link opens the one row. */
const record = (r) => { const t = /energy_usage_large_commercial_buildings_reported_\d{4}/.exec(r.url)?.[0]; return t && r.url.includes("carto.com") ? `https://phl.carto.com/api/v2/sql?q=select+*+from+${t}+where+portfolio_manager_id='${r.pm}'&format=csv&filename=${t}_${r.pm}&skipfields=cartodb_id,the_geom,the_geom_webmercator` : r.url; };
/** Two properties read as one hospital: fuels, emissions and floor area added, electricity's figure weighted by use. */
function together(a, b) {
  const years = new Map(); for (const [y, x] of a.years) {
    const z = b.years.get(y); if (!z || x.state !== "good" || z.state !== "good") { years.set(y, { ...x, parts: z ? [x, z] : [x], state: z && x.state === "good" ? z.state : x.state }); continue; }
    const o = { ...x, parts: [x, z], tons: x.tons + z.tons, area: x.area + z.area }; for (const k of KEYS) o[k] = x[k] + z[k]; o.sum = x.sum + z.sum; o.eui = o.sum / o.area; o.kg = (o.tons - others(o)) / o.e; o.fig = x.fig === z.fig ? x.fig : o.kg; years.set(y, o);
  }
  return { ...a, id: WHOLE, base: a.base, name: BUILDING.hup[0], short: BUILDING.hup[1], years };
}
function read(rows) {
  const sites = new Map();
  for (const r of rows) {
    const id = String(SAME[r.pm] ?? r.pm), year = Number(r.year), x = { pm: r.pm, id, year, filed: r.filed, address: r.address, url: record(r), eui: r.eui, published: r.fa, tons: r.tons, blank: r.e === null };
    for (const k of KEYS) x[k] = (r[k] ?? 0) / 1e6; // blank and zero both mean the fuel is not used, except electricity
    x.sum = KEYS.reduce((n, k) => n + x[k], 0); const rest = others(x);
    if (x.blank || !x.tons) x.state = "blank";
    else {
      const off = Math.min(...(FIGURES[year] ?? []).map((f) => Math.abs((x.e * f + rest) / x.tons - 1)), Infinity);
      x.state = r.eui > 5000 || off > 1 ? "wrong" : off > .01 ? "unlisted" : "good"; if (x.state === "good") { x.kg = (x.tons - rest) / x.e; const known = FIGURES[year].find((f) => Math.abs(f - x.kg) < .05); x.fig = known ?? x.kg; } // kg closes the sum exactly; fig is the same figure without the rounding of the reported tons
    }
    x.area = x.state === "good" && x.eui ? x.sum / x.eui : null; // million square feet behind the published energy per square foot; the published area is sometimes blank, zero or old
    // About as much steam as electricity, after almost none before.
    if (id === "2848414" && year >= 2023 && x.s > 100) x.doubt = "Steam doubtful: 226 billion Btu, after 0.2 in 2021";
    if (id === "70175892") x.doubt = "Also counts the Main and Thompson buildings, which report on their own too";
    if (!sites.has(id)) { const w = WHO[id], b = BUILDING[id]; sites.set(id, { id, who: w, base: w ? show(w) : b?.[0] ?? r.filed, name: b?.[0] ?? (w ? show(w) : r.filed), short: b?.[1] ?? (w ? short(w) : r.filed), former: w ? former(w) : [], years: new Map() }); }
    const site = sites.get(id), before = site.years.get(year);
    if (!before || before.blank) site.years.set(year, x); else before.also = x; // the city took two reports: the one with lower emissions stands, as it uses the newer electricity figure
  }
  return sites;
}
export const reason = (site, year) => WHY[site.years.get(year)?.state ?? "none"] ?? null;
export const good = (site, year) => site?.years.get(year)?.state === "good";
/** Fuels can be read, whether or not they explain the emissions. */
export const mixed = (site, year) => ["good", "unlisted"].includes(site?.years.get(year)?.state);
/** Main and Thompson are also counted in the report for three buildings, in a year when there is one. */
export const inside = (sites, site, year) => ["3635906", "3632497"].includes(site.id) && !!sites.get("70175892")?.years.has(year);
export const kg = (r, k) => (k === "e" ? r.kg : FUELS[k].kg);
/** Whole numbers that still add up to the total shown. */
export function whole(parts, total) {
  const out = parts.map(Math.floor), left = total - out.reduce((a, b) => a + b, 0), order = parts.map((p, i) => [p - Math.floor(p), i]).sort((a, b) => b[0] - a[0]);
  for (let i = 0; i < left && i < order.length; i++) out[order[i][1]]++; return out.map((n) => n || 0);
}
/** One site between two years. Each fuel: its change in use × the mean of the two carbon figures. f: the change in electricity's figure × mean electricity. The five add up exactly. */
export function change(site, from, to) {
  const a = site.years.get(from), b = site.years.get(to), split = good(site, from) && good(site, to); if (!a?.tons || !b?.tons || a.blank || b.blank || a.state === "wrong" || b.state === "wrong") return null;
  if (site.recounted && !split) return null; // its electricity figure is not known, so it cannot be counted at another
  const net = Math.round(b.tons) - Math.round(a.tons), x = { site, a, b, split, net, pct: (b.tons / a.tons - 1) * 100, energy: (b.sum / a.sum - 1) * 100, area: a.area && b.area ? (b.area / a.area - 1) * 100 : null };
  if (split) {
    const raw = { e: (b.e - a.e) * (a.kg + b.kg) / 2, f: (b.kg - a.kg) * (a.e + b.e) / 2 }; for (const k of ["g", "s", "o"]) raw[k] = (b[k] - a[k]) * FUELS[k].kg;
    const ks = Object.keys(raw), w = whole(ks.map((k) => raw[k]), net); x.raw = raw; x.t = Object.fromEntries(ks.map((k, i) => [k, w[i]])); x.use = KEYS.reduce((n, k) => n + x.t[k], 0);
  }
  return x;
}
