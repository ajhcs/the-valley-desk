// Yearly county figures from four publishers, joined on county and calendar year, the open hospitals, and the shapes of the nine counties.
import { q, fmt, loadGeo } from "../shared/page.js";
export const ORDER = ["42101", "42091", "42045", "42029", "42017", "34021", "34005", "34007", "34015"];
/** Every year any measure has. Deaths run from 2019 to 2024, the other six from 2015 to 2025. */
export const YEARS = Array.from({ length: 11 }, (_, i) => 2015 + i);
export const STATE = (c) => (String(c).startsWith("42") ? "Pennsylvania" : "New Jersey");
const usd = (v, d = 0) => fmt.usd(v, d), pct = (v, d = 1) => fmt.pct(v, d), num = (v, d = 1) => fmt.n(v, d);
/* ends is the unit as it stands at the end of a scale; least and most are the decimals the source can bear; count is what stands behind the rate; line is the one line under the title; said and basis are what a citation has to add; by is the publisher */
const DEATHS = { g: 0, unit: "per 100,000 people", ends: "per 100,000", f: num, kind: "", least: 1, most: 1, count: ["death", "deaths"], line: "per 100,000 people, by residence, not age-adjusted", basis: "by county of residence, not age-adjusted", by: 0 };
const SHARE = { g: 1, unit: "of private jobs", ends: "of private jobs", f: pct, kind: "%", least: 1, most: 2, count: ["job", "jobs"], line: "share of private jobs", said: ", as a share of all private jobs", basis: "", by: 1 };
const DOLLARS = { g: 2, f: usd, kind: "$", least: 0, most: 0, basis: "not adjusted for inflation" };
/** Four groups, one unit and one scale in each: deaths, shares of jobs, dollars, applications. Each ends on a number its quarters divide, with room past the longest bar of any year for its figure and its county. */
export const SCALE = [100, 40, 200000, 40];
export const MEASURES = [
  { id: "overdose", name: "Overdose deaths", ...DEATHS, means: "deaths from drug overdose among people who lived in the county, in the calendar year, for every 100,000 residents, not age-adjusted" },
  { id: "firearm", name: "Firearm deaths", ...DEATHS, means: "deaths from firearm injury among people who lived in the county, in the calendar year, for every 100,000 residents, not age-adjusted; some are also counted as homicides or suicides" },
  { id: "homicide", name: "Homicides", ...DEATHS, means: "deaths by homicide among people who lived in the county, in the calendar year, for every 100,000 residents, not age-adjusted" },
  { id: "suicide", name: "Suicides", ...DEATHS, means: "deaths by suicide among people who lived in the county, in the calendar year, for every 100,000 residents, not age-adjusted" },
  { id: "healthshare", name: "Health and social care jobs by workplace", ...SHARE, means: "private jobs in health care and social assistance (NAICS 62) located in the county, as a share of all private jobs located there" },
  { id: "hospshare", name: "Hospital jobs by workplace", ...SHARE, means: "private hospital jobs (NAICS 622) located in the county, as a share of all private jobs located there; jobs at government hospitals are not counted" },
  { id: "pay", name: "Private and government pay by workplace", unit: "per private or government job", ends: "per job", ...DOLLARS, line: "average per job, not adjusted for inflation", said: ", average per job", by: 1, count: ["job", "jobs"], means: "average annual pay of all covered jobs located in the county, private and government, in current dollars" },
  { id: "income", name: "Income by residence", unit: "per resident", ends: "per resident", ...DOLLARS, line: "per resident, not adjusted for inflation", by: 2, count: "$B", means: "personal income of the people who live in the county, wherever they work, divided by residents, in current dollars" },
  { id: "gdp", name: "GDP by workplace", unit: "per resident", ends: "per resident", ...DOLLARS, line: "output made there per resident, not inflation-adjusted", by: 3, count: "$B", means: "gross domestic product of the county, divided by its residents, in current dollars" },
  { id: "apps", g: 3, name: "Business applications", unit: "per 1,000 residents", ends: "per 1,000", f: num, kind: "", least: 1, most: 2, count: ["application", "applications"], line: "per 1,000 residents", basis: "", by: 4, means: "business applications in the calendar year for every 1,000 residents; an application is not yet a business; counted in whole weeks, 53 of them in 2020 and in 2025 and 52 in the other years; the Census Bureau adds a little noise to each count" },
];
/** The next plain number at or above v, for the end of a scale. */
const above = (v) => { const k = 10 ** Math.floor(Math.log10(v)); return [1, 1.2, 1.4, 1.5, 1.6, 1.8, 2, 2.5, 3, 3.5, 4, 5, 6, 8, 10].map((x) => +(x * k).toPrecision(3)).find((x) => x >= v); };

export async function load() {
  const [econ, jobs, deaths, hospitals, geo] = await Promise.all([q("economy"), q("jobs"), q("deaths"), q("hospitals"), loadGeo("counties")]);
  const m = new Map(), put = (id, c, y, v, o = {}) => m.set(`${id}|${c}|${y}`, { v: v ?? null, ...o });
  const by = {}; for (const r of econ) Object.assign((by[`${r.county_fips}|${r.year}`] ??= {}), Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null)));
  for (const r of Object.values(by)) {
    const dollars = (v) => Number.isFinite(v) ? v * 1000 : null;
    const perThousand = (v) => Number.isFinite(v) && r.people > 0 ? (v * 1000) / r.people : null;
    put("income", r.county_fips, r.year, r.income, { n: dollars(r.total) });
    put("gdp", r.county_fips, r.year, perThousand(r.gdp), { n: dollars(r.gdp) });
    put("apps", r.county_fips, r.year, perThousand(r.apps), { n: r.apps ?? null, begins: r.begins, ends: r.ends });
  }
  for (const row of jobs) {
    const r = row.withheld ? { ...row, jobs: null, pay: null, share: null } : row;
    if (r.industry === "10") put("pay", r.county_fips, r.year, r.pay, { n: r.jobs });
    if (r.industry === "62") put("healthshare", r.county_fips, r.year, r.share, { n: r.jobs, withheld: !!r.withheld });
    if (r.industry === "622") put("hospshare", r.county_fips, r.year, r.share, { n: r.jobs, withheld: !!r.withheld });
  }
  const key = { "drug-overdose": "overdose", "firearm-injury": "firearm", homicide: "homicide", suicide: "suicide" }, counted = new Map();
  for (const r of deaths) if (r.measure.endsWith("-deaths")) counted.set(`${r.measure.slice(0, -7)}|${r.county_fips}|${r.year}`, r.suppressed ? null : r.value);
  for (const r of deaths) if (r.measure.endsWith("-rate")) { const k = r.measure.slice(0, -5); put(key[k], r.county_fips, r.year, r.value, { n: counted.get(`${k}|${r.county_fips}|${r.year}`) ?? null, modeled: /Modeled/.test(r.kind) }); }
  const get = (id, c, y) => m.get(`${id}|${c}|${y}`);
  // A row keeps its scale through every year. Closed, it has the scale of its group. Open, it keeps that too, unless its own figures would crowd into the first part of it: then it takes the plain number that no county passes in any year, and says so.
  for (const x of MEASURES) {
    x.years = YEARS.filter((y) => ORDER.some((c) => get(x.id, c, y)?.v != null));
    const own = above(Math.max(...x.years.flatMap((y) => ORDER.map((c) => get(x.id, c, y)?.v ?? 0)))); x.group = SCALE[x.g]; x.own = own < x.group * .6; x.max = x.own ? own : x.group;
    x.ending = (max) => `${x.kind === "$" ? `$${max / 1000}K` : `${max}${x.kind}`} ${x.ends}`;
  }
  return { get, hospitals, shapes: shapesOf(geo) };
}
/** Every county in the same kilometres, so their sizes are true beside each other. */
function shapesOf(geo) {
  const kx = 111.32 * Math.cos((40.05 * Math.PI) / 180), at = ([a, b]) => [(a + 75.3) * kx, (40.05 - b) * 111.32], out = {}, all = [];
  for (const f of geo.features) {
    const g = f.geometry, rings = (g.type === "Polygon" ? [g.coordinates] : g.coordinates).flat().map((r) => r.map(at)), big = rings.reduce((a, b) => (b.length > a.length ? b : a)), pts = rings.flat(); all.push(...pts);
    const box = boxOf(pts), cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2, foot = big.reduce((a, b) => (b[1] > a[1] ? b : a));
    // the roomiest point inside, where a number can stand clear of the border
    const far = (x, y) => { let inside = false, near = 1e9; for (let i = 1; i < big.length; i++) { const [a, b] = big[i - 1], [c, d] = big[i]; if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) inside = !inside; const t = Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2 || 1))); near = Math.min(near, Math.hypot((x - a - t * (c - a)) * .75, y - b - t * (d - b))); } return inside ? near : -near; };
    let heart = [cx, cy], best = -1e9; for (let i = 1; i < 30; i++) for (let j = 1; j < 30; j++) { const x = box[0] + ((box[2] - box[0]) * i) / 30, y = box[1] + ((box[3] - box[1]) * j) / 30, r = far(x, y); if (r > best) { best = r; heart = [x, y]; } }
    out[f.properties.county] = { d: rings.map((r) => `M${r.map(([x, y]) => `${(x - cx).toFixed(2)} ${(y - cy).toFixed(2)}`).join("L")}z`).join(""), cx, cy, w: box[2] - box[0], h: box[3] - box[1], foot: [foot[0] - cx, foot[1] - cy], heart: [heart[0] - cx, heart[1] - cy] };
  }
  const b = boxOf(all); return { all: out, cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, w: b[2] - b[0], h: b[3] - b[1] };
}
const boxOf = (p) => p.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [1e9, 1e9, -1e9, -1e9]);
