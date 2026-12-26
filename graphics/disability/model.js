// The survey table, as groups of people: a county, or all nine, for everyone, women and girls, or men and boys. Six ages each.
import { COUNTIES } from "../shared/page.js";
export const AGES = ["0–4", "5–17", "18–34", "35–64", "65–74", "75+"], SAID = ["under 5", "5 to 17", "18 to 34", "35 to 64", "65 to 74", "75 and over"];
export const FIPS = Object.keys(COUNTIES), SEXES = { all: "Everyone", w: "Women and girls", m: "Men and boys" };
export const full = (c) => (c === "all" ? "Nine counties" : c === "42101" ? "Philadelphia" : `${COUNTIES[c]} County`), short = (c) => (c === "all" ? "Nine counties" : COUNTIES[c]);
/** The two five-year averages the survey gives here. They share no year. Newest first. */
export const YEARS = { 2024: "2020 to 2024", 2019: "2015 to 2019" };
let at, ofYears = "2024";
export const load = (rows) => { at = new Map(rows.map((r) => [`${r.t.slice(-4)}/${r.n}/${r.c}`, r])); };
/** Every group is read from one period; nothing joins the two. */
export const setYears = (y) => { ofYears = y; };
/** The published line for a sex and an age. part: 0 everyone, 1 with a disability. */
export const line = (sex, i, part) => (sex === "m" ? 3 : 22) + 3 * i + part;
export const cell = (sex, i, part, c) => at.get(`${ofYears}/${line(sex, i, part)}/${c}`);
/** Lines added together: margins by root sum of squares, the largest margin among zeros counted once. */
function add(cells) { let v = 0, s = 0, z = 0; for (const r of cells) { if (!r || r.v === null || r.m === null) return null; v += r.v; if (r.v) s += r.m ** 2; else z = Math.max(z, r.m ** 2); } return { v, m: Math.sqrt(s + z) }; }
const memo = new Map();
/** { n people, bands: [{ all, yes, share, p, m }] }: share of the group's people, share with a disability, its 90% margin. Fractions. */
export function group(place, sex) {
  const key = `${ofYears}/${place}/${sex}`; if (memo.has(key)) return memo.get(key);
  const places = place === "all" ? FIPS : [place], sexes = sex === "all" ? ["m", "w"] : [sex], sum = (i, part) => add(places.flatMap((c) => sexes.map((x) => cell(x, i, part, c))));
  const raw = AGES.map((_, i) => [sum(i, 0), sum(i, 1)]), n = raw.reduce((t, [a]) => t + (a?.v ?? 0), 0);
  const bands = raw.map(([a, y]) => { if (!a || !y || !a.v) return { all: a?.v ?? null, yes: null, share: a ? a.v / n : 0, p: null, m: null }; const p = y.v / a.v, u = y.m ** 2 - (p * a.m) ** 2; return { all: a.v, yes: y.v, share: a.v / n, p, m: Math.sqrt(u >= 0 ? u : y.m ** 2 + (p * a.m) ** 2) / a.v }; });
  const g = { place, sex, n, bands, yes: bands.some((b) => b.yes === null) ? null : bands.reduce((t, b) => t + b.yes, 0), mix: Object.assign(bands.map((b) => b.share), { lost: raw.some(([a]) => !a) }), p: bands.map((b) => b.p), m: bands.map((b) => b.m) }; memo.set(key, g); return g;
}
/** A group's own rate at every age, for people of the ages in mix. Percent, with a 90% margin; the mix is taken as known. */
export function rate(g, mix) { let p = 0, m = 0; if (mix.lost || g.p.includes(null)) return { p: null, m: null }; g.p.forEach((x, i) => { p += mix[i] * x; m += (mix[i] * g.m[i]) ** 2; }); return { p: 100 * p, m: 100 * Math.sqrt(m) }; }
