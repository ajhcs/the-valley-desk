import { q } from "../shared/page.js";
import { show, short, entity, find } from "../shared/names.js";

/** PHC4 shortens hospital names, and four of its names ("Pennsylvania", "Temple University"...) read as something else, so every one is matched here by hand. */
const SITE = { "bryn-mawr": "bryn-mawr-hospital", "chester-county": "chester-county-hospital", doylestown: "doylestown-hospital", "grand-view": "st-lukes-grand-view", "st-luke-s-grand-view": "st-lukes-grand-view", "holy-redeemer": "holy-redeemer", "hospital-fox-chase-cancer": "fox-chase", "hospital-university-pa": "hospital-of-the-university-of-pennsylvania", "jefferson-abington": "jefferson-abington", "jefferson-einstein-mont": "jefferson-einstein-montgomery", "jefferson-einstein-phil": "jefferson-einstein-philadelphia", "jefferson-health-ne": "jefferson-northeast", "jefferson-lansdale": "jefferson-lansdale", "lankenau-mc": "lankenau", "lower-bucks": "lower-bucks", "mercy-fitzgerald": "mercy-fitzgerald", "methodist-division-tjuh": "jefferson-methodist", nazareth: "nazareth", paoli: "paoli-hospital", "penn-presbyterian": "penn-presbyterian", pennsylvania: "pennsylvania-hospital", phoenixville: "phoenixville", pottstown: "pottstown", "riddle-memorial": "riddle-hospital", "roxborough-memorial": "roxborough", "st-luke-s-upper-bucks": "st-lukes-upper-bucks", "st-mary-mc": "st-mary", "temple-chestnut-hill": "temple-chestnut-hill", "temple-university": "temple-university-hospital", "thomas-jefferson-univ": "thomas-jefferson-university-hospital" };
/** PHC4's name for the condition: [slug, the name in full, the name on a lane]. */
const COND = { "Abnormal Heartbeat": ["heartbeat", "Abnormal heartbeat"], "Back Problem Medical Management": ["back", "Back problem, medical management", "Back problem"], "Blood Clot in Lung": ["lung-clot", "Blood clot in lung"], "Chest Pain": ["chest-pain", "Chest pain"], COPD: ["copd", "Chronic obstructive pulmonary disease (COPD)", "COPD"], "Diabetes Medical Management": ["diabetes", "Diabetes, medical management", "Diabetes"], "Heart Attack Medical Management": ["heart-attack", "Heart attack, medical management", "Heart attack"], "Heart Failure": ["heart-failure", "Heart failure"], "Intestinal Obstruction": ["obstruction", "Intestinal obstruction"], "Kidney Failure Acute": ["kidney-failure", "Kidney failure, acute", "Acute kidney failure"], "Kidney and Urinary Tract Infection": ["urinary", "Kidney and urinary tract infection", "Urinary infection"], "Pneumonia Aspiration": ["aspiration", "Pneumonia, aspiration", "Aspiration pneumonia"], "Pneumonia Infectious": ["pneumonia", "Pneumonia, infectious", "Infectious pneumonia"], "Respiratory Failure": ["respiratory", "Respiratory failure"], Sepsis: ["sepsis", "Sepsis"], "Stomach and Intestinal Bleeding": ["bleeding", "Stomach and intestinal bleeding", "Intestinal bleeding"], Stroke: ["stroke", "Stroke"] };
const one = (v) => Math.round(v * 10) / 10;

const MONTH = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** Each report on its own, the later one first. Two years are never added together: a result only knows the same result in the other year. */
export async function load() {
  const [rows, sources] = await Promise.all([q("results"), q("source")]), years = sources.map((s) => year(rows.filter((r) => r.report === s.report), s));
  for (const [i, D] of years.entries()) for (const x of D.R) x.other = years[1 - i]?.of.get(x.id) ?? null;
  // One order of hospitals and conditions for both years, so that a change of year moves the results and not the table.
  const [D] = years, byH = [...D.H.values()].sort((a, b) => b.more - a.more || a.fewer - b.fewer || a.short.localeCompare(b.short)).map((x) => x.id), byC = [...D.C.values()].sort((a, b) => b.more - a.more || b.n - a.n).map((x) => x.id);
  for (const E of years) { E.byH = byH.map((id) => E.H.get(id)).filter(Boolean); E.byC = byC.map((id) => E.C.get(id)).filter(Boolean); }
  return new Map(years.map((E) => [String(E.report), E]));
}
function year(rows, source) {
  const H = new Map(), C = new Map(), R = [], report = source.report;
  for (const r of rows) {
    const name = SITE[r.site] ?? find(r.reported), ccn = name && entity(name).ids.find((i) => /^ccn:39\d+$/.test(i)), id = ccn ? `facility:${ccn.slice(4)}` : `site:${name ?? r.site}`;
    if (!H.has(id)) H.set(id, { id, name, full: name ? show(name) : r.reported, short: name ? short(name) : r.reported, reported: r.reported, county: r.county, ccn: ccn?.slice(4), all: [] });
    const [cid, full, brief] = COND[r.condition] ?? [r.condition.toLowerCase().replace(/[^a-z]+/g, "-"), r.condition]; if (!C.has(cid)) C.set(cid, { id: cid, full, short: brief ?? full, all: [] });
    const known = r.rate !== null && r.erate !== null, x = { ...r, id: `${id}.${cid}`, record: r.id, period: report, h: H.get(id), c: C.get(cid), known, mark: !known ? null : r.back > r.high ? 1 : r.back < r.low ? -1 : 0 };
    if (known) { x.gap = one(r.rate - r.erate); x.lo = 100 * r.low / r.n; x.hi = 100 * r.high / r.n; }
    H.get(id).all.push(x); C.get(cid).all.push(x); R.push(x);
  }
  for (const o of [...H.values(), ...C.values()]) Object.assign(o, tally(o.all));
  const [first, last] = [rows[0].first_day, rows[0].last_day], [y0, y1] = [first.slice(0, 4), last.slice(2, 4)];
  return { report, R, H, C, source: { ...source, title: source.title.replace(/ \(.*\)$/, "") }, of: new Map(R.map((x) => [x.id, x])), whole: tally(R), first, last, period: `${MONTH(first)}–${MONTH(last)}`, brief: `${y0}–${y1}`, released: source.attribution.match(/released (\w+ \d{4})/)?.[1] ?? "" };
}
/** Results above, below and within their range, and the stays, returns and expected returns added up. */
export function tally(all) {
  const k = all.filter((x) => x.known), n = (m) => k.filter((x) => x.mark === m).length, sum = (f) => k.reduce((s, x) => s + x[f], 0);
  return { known: k.length, more: n(1), fewer: n(-1), within: n(0), none: all.length - k.length, n: sum("n"), back: sum("back"), expected: one(sum("expected")) };
}
