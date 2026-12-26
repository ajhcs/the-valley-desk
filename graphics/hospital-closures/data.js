// Thirteen closings with a dated notice, and which recorded step ended which service. Every date comes from the record.
import { q } from "../shared/page.js";
import { link } from "../shared/corner.js";
export const SERVICES = ["inpatient", "emergency", "maternity"];
export const LABEL = { inpatient: "Beds", emergency: "Emergency", maternity: "Births" };
/** Hospitals whose record names the owner under another part, and their full names at the time. */
const FULL = { "st-francis-trenton": "Capital Health – East Trenton, the former St. Francis Medical Center", taylor: "Taylor Hospital", "crozer-chester": "Crozer-Chester Medical Center", jennersville: "Jennersville Hospital", "delaware-county-memorial": "Delaware County Memorial Hospital", hahnemann: "Hahnemann University Hospital", brandywine: "Brandywine Hospital", "suburban-community": "Suburban Community Hospital", "graduate-hospital": "Graduate Hospital", parkview: "Parkview Hospital", "einstein-elkins-park": "Einstein Medical Center Elkins Park", "st-josephs-hospital": "St. Joseph’s Hospital", northeastern: "Northeastern Hospital" };
/** Why a last day, or a notice, is a range: read from the notes on the steps. [words, event, source] is a link. */
const WHY = {
  "taylor/inpatient": [["The court’s patient care ombudsman", "closure:taylor-2025", "src-1"], " dates the last patient April 25; ", ["the state emergency agency", "closure:taylor-2025", "src-2"], " says April 26."],
  "crozer-chester/maternity": [["The ombudsman’s report", "maternity:crozer-chester-2025", "src-1"], " gives April 2025 without a day, so the earliest day counted is the April 21 notice. A delivery team stayed on call until the emergency department closed April 30."],
  "delaware-county-memorial/inpatient": [["Five inpatients remained", "closure:dcmh-2022", "src-4"], " on November 7. No source gives the day the last one left that month."],
  "hahnemann/inpatient": [["The court’s patient care ombudsman", "closure:hahnemann-2019", "src-1"], " dates the last patient July 25; ", ["the historic nomination", "closure:hahnemann-2019", "src-4"], " says July 26."],
  "hahnemann/maternity": [["WHYY", "maternity:hahnemann-2019", "src-2"], " dates the letter to patients July 8. It was sent July 9."],
  "parkview/inpatient": [["Reported July 3, 2003", "closure:parkview-2003", "src-1"], ", without the day it was announced. Inpatient care ended between August 11 and September 8."],
  "einstein-elkins-park/inpatient": [["Acute care moved out", "emergency:elkins-park-2023", "src-5"], " during June 2023. No source gives the last day."],
};
/* Where births are on record, by Medicare number: the two states' yearly tables. */
const PLACE = {
  390203: ["Doylestown Hospital", "Bucks"], 390057: ["Grand View Hospital", "Bucks"], 390035: ["St. Luke’s Upper Bucks", "Bucks"], 390258: ["St. Mary Medical Center", "Bucks"], 390070: ["Lower Bucks Hospital", "Bucks"], 390179: ["Chester County Hospital", "Chester"], 390153: ["Paoli Hospital", "Chester"], 390127: ["Phoenixville Hospital", "Chester"], 390220: ["Jennersville Hospital", "Chester"], 390076: ["Brandywine Hospital", "Chester"], 390222: ["Riddle Hospital", "Delaware"], 390081: ["Delaware County Memorial Hospital", "Delaware"], 390180: ["Crozer-Chester Medical Center", "Delaware"], 390231: ["Jefferson Abington Hospital", "Montgomery"], 390329: ["Jefferson Einstein Montgomery", "Montgomery"], 390097: ["Holy Redeemer Hospital", "Montgomery"], 390139: ["Bryn Mawr Hospital", "Montgomery"], 390195: ["Lankenau Medical Center", "Montgomery"], 390123: ["Pottstown Hospital", "Montgomery"], 390108: ["Montgomery Hospital", "Montgomery"], 390012: ["Lansdale Hospital", "Montgomery"], 390116: ["Mercy Suburban Hospital", "Montgomery"], 390142: ["Jefferson Einstein Philadelphia", "Philadelphia"], 393303: ["Children’s Hospital of Philadelphia", "Philadelphia"], 390111: ["Hospital of the University of Pennsylvania", "Philadelphia"], 390226: ["Pennsylvania Hospital", "Philadelphia"], 390027: ["Temple University Hospital", "Philadelphia"], 390174: ["Thomas Jefferson University Hospital", "Philadelphia"], 390290: ["Hahnemann University Hospital", "Philadelphia"], 390026: ["Chestnut Hill Hospital", "Philadelphia"], 390080: ["Jeanes Hospital", "Philadelphia"], 310057: ["Virtua Mount Holly Hospital", "Burlington"], 310014: ["Cooper University Hospital", "Camden"], 310029: ["Our Lady of Lourdes, Camden", "Camden"], 310022: ["Virtua Voorhees Hospital", "Camden"], 310086: ["Jefferson Washington Township Hospital", "Gloucester"], 310069: ["Inspira Mullica Hill", "Gloucester", "2019-12-15"], 310081: ["Inspira Woodbury", "Gloucester"], 310044: ["Capital Health – Hopewell", "Mercer"], 310092: ["Capital Health Regional", "Mercer"], 310110: ["Robert Wood Johnson Hamilton", "Mercer"],
};
/** Fewer births than this in a year are births that happened there, not a maternity service. */
const FEWEST = 10;
/** Services with no step of their own whose end the state's birth tables show: [Medicare number]. */
const TABLED = { jennersville: { maternity: "390220" } };
/** Births that ended, moved or paused: [place, county, event, step, word]. */
const STOPPED = [
  ["Jeanes Hospital", "Philadelphia", "maternity:jeanes-2007", 2, "ended"], ["Chestnut Hill Hospital", "Philadelphia", "maternity:chestnut-hill-2008", 1, "ended"], ["Brandywine Hospital", "Chester", "maternity:brandywine-2008", 0, "ended"], ["Lansdale Hospital", "Montgomery", "maternity:lansdale-2008", 1, "ended"], ["Northeastern Hospital", "Philadelphia", "closure:northeastern-2009", 1, "ended"], ["Lourdes, Willingboro", "Burlington", "maternity:lourdes-willingboro-2010", 1, "ended"], ["Mercy Suburban Hospital", "Montgomery", "maternity:mercy-suburban-2010", 1, "ended"], ["Capital Health – Mercer", "Mercer", "maternity:capital-health-mercer-2011", 2, "moved"], ["Hahnemann University Hospital", "Philadelphia", "maternity:hahnemann-2019", 1, "ended"], ["Inspira Woodbury", "Gloucester", "maternity:inspira-woodbury-2019", 1, "moved"], ["Delaware County Memorial Hospital", "Delaware", "maternity:dcmh-2022", 1, "ended"], ["Crozer-Chester Medical Center", "Delaware", "maternity:crozer-chester-2025", 2, "ended"], ["Temple University Hospital", "Philadelphia", "maternity:temple-main-2025", 1, "moved"], ["Grand View Hospital", "Bucks", "maternity:grand-view-2025", 1, "paused"],
];
/** What was written then about where births could go: event, source, day published. */
const READ = { "Hahnemann University Hospital": ["maternity:hahnemann-2019", "src-2", "2019-07-10"], "Delaware County Memorial Hospital": ["maternity:dcmh-2022", "src-1", "2022-01-07"] };
const HOME = { "crozer-chester": "Crozer-Chester Medical Center", "delaware-county-memorial": "Delaware County Memorial Hospital", hahnemann: "Hahnemann University Hospital", brandywine: "Brandywine Hospital", "suburban-community": "Mercy Suburban Hospital", northeastern: "Northeastern Hospital" };
// ends: service -> [event, step, a step on which it was still running]. gone: a service that had already ended before the closing was announced.
const CLOSINGS = [
  { id: "st-francis-trenton", name: "St. Francis|Trenton", ends: { emergency: ["emergency:capital-health-east-trenton-2025", 4] }, gone: { inpatient: ["emergency:capital-health-east-trenton-2025", 1] } },
  { id: "taylor", name: "Taylor", ends: { inpatient: ["closure:taylor-2025", 2], emergency: ["emergency:taylor-2025", 2] } },
  { id: "crozer-chester", name: "Crozer-Chester", ends: { inpatient: ["closure:crozer-chester-2025", 3], emergency: ["emergency:crozer-chester-2025", 2], maternity: ["maternity:crozer-chester-2025", 2] } },
  { id: "jennersville", name: "Jennersville", ends: { inpatient: ["closure:jennersville-2021", 3], emergency: ["emergency:jennersville-2021", 3] } },
  { id: "delaware-county-memorial", name: "Delaware County|Memorial", ends: { inpatient: ["closure:dcmh-2022", 4, 3], emergency: ["emergency:dcmh-2022", 3] }, gone: { maternity: ["maternity:dcmh-2022", 1] } },
  { id: "hahnemann", name: "Hahnemann", ends: { inpatient: ["closure:hahnemann-2019", 3], emergency: ["emergency:hahnemann-2019", 3], maternity: ["maternity:hahnemann-2019", 1] } },
  { id: "brandywine", name: "Brandywine", ends: { inpatient: ["closure:brandywine-2022", 1], emergency: ["emergency:brandywine-2022", 1] }, gone: { maternity: ["maternity:brandywine-2008", 0] } },
  { id: "suburban-community", name: "Suburban|Community", ends: { inpatient: ["closure:suburban-2025", 2], emergency: ["closure:suburban-2025", 1] }, gone: { maternity: ["maternity:mercy-suburban-2010", 1] } },
  { id: "graduate-hospital", name: "Graduate", ends: { inpatient: ["closure:graduate-2007", 1] } },
  { id: "parkview", name: "Parkview", ends: { inpatient: ["closure:parkview-2003", 1] } },
  { id: "einstein-elkins-park", name: "Einstein|Elkins Park", ends: { inpatient: ["emergency:elkins-park-2023", 1], emergency: ["emergency:elkins-park-2023", 2] } },
  { id: "st-josephs-hospital", name: "St. Joseph’s|Hospital", ends: { inpatient: ["closure:st-josephs-2016", 1], emergency: ["closure:st-josephs-2016", 1] } },
  { id: "northeastern", name: "Northeastern", ends: { inpatient: ["closure:northeastern-2009", 1], emergency: ["emergency:northeastern-2009", 1], maternity: ["closure:northeastern-2009", 1] } },
];
/** Closings on record whose notice has no usable date. */
const UNDATED = { "closure:city-avenue-2000": "City Avenue", "closure:cooper-center-city-1993": "Cooper Center City", "closure:germantown-1999": "Germantown", "closure:jefferson-ford-road-1995": "Jefferson Ford Road", "closure:jfk-memorial-philadelphia-2000": "JFK Memorial", "closure:mcp-lawndale-1992": "Medical College, Lawndale", "closure:mount-sinai-philadelphia-1997": "Mt. Sinai", "closure:neumann-temple-east-1999": "Neumann", "closure:sacred-heart-norristown-1994": "Sacred Heart, Norristown", "closure:university-medical-center-1988": "University Medical Center", "closure:zurbrugg-riverside-1995": "Zurbrugg, Riverside" };

const n = (iso) => Date.parse(`${iso}T00:00:00Z`) / 864e5, later = (a, b) => (a > b ? a : b);
const part = (iso, o) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...o });
/** May 2 · Apr 21–30 · Aug 11–Sep 8, no finer than recorded; the year only when asked for. */
export function when({ lo, hi }, year) {
  const md = (d) => part(d, { month: "short", day: "numeric" }), y = year ? `, ${hi.slice(0, 4)}` : "";
  if (lo === hi) return md(lo) + y;
  return (lo.slice(0, 7) === hi.slice(0, 7) ? `${md(lo)}–${+hi.slice(8)}` : `${md(lo)}–${md(hi)}`) + y;
}
/** When a service that ended earlier ended: 2010, Jan 2022 or Dec 21, 2022. */
const ended = (x) => (x.precision === "year" ? x.lo.slice(0, 4) : x.precision === "month" ? part(x.lo, { month: "short", year: "numeric" }) : when(x, true));

export async function load() {
  const [steps, sources, people, births] = await Promise.all([q("steps"), q("sources"), q("people"), q("births")]);
  const at = new Map(steps.map((x) => [`${x.event}|${x.pos}`, x])), step = ([e, p]) => { const x = at.get(`${e}|${p}`); if (!x?.lo) throw new Error(`no dated step ${e} ${p}`); return x; };
  const cite = new Map(sources.map((x) => [`${x.event}|${x.id}`, x]));
  const from = (x) => JSON.parse(x.source_ids || "[]").map((i) => cite.get(`${x.event}|${i}`)).filter(Boolean);
  /** Who ran it then: the owner on record, or the operator or seller where no owner is named. */
  const ran = (events) => { const all = people.filter((x) => events.includes(x.event) && !/Medicare provider|d\/b\/a|LLC$/.test(x.name)), get = (r) => [...new Set(all.filter((x) => x.role === r).map((x) => x.name))]; const own = get("owner")[0], run = get("operator")[0], sold = get("seller")[0]; return own ? { word: "Owner then", name: own, also: events.some((e) => /east-trenton/.test(e)) ? `run by ${run}` : "" } : run && !/Good Shepherd/.test(run) ? { word: "Operator then", name: run } : { word: "Owner then", name: sold }; };
  /** The end of births as the state's tables show it: the first year that leaves the hospital out, or gives a handful, after its last year with births. */
  const lastTable = (all) => { const last = all.filter((y) => y.n >= FEWEST).at(-1).year, next = all.find((y) => y.year > last); return { text: `by ${next.year}`, lo: `${last}-01-01`, hi: `${next.year}-12-31`, url: next.url }; };
  const ending = (all) => { const x = lastTable(all); return { text: `ended ${x.text}`, url: x.url }; };
  /** Births at other hospitals on one date: a report for that year, births that stopped later, births that had stopped, and hospitals whose reports cover other years only. */
  function elsewhere(day, home) {
    const year = day.hi.slice(0, 4), on = [], before = [], seen = new Set([home]);
    for (const [name, county, e, p, word] of STOPPED) { if (name === home) continue; const x = step([e, p]), row = { name, county, text: `${word} ${ended(x)}`, url: from(x)[0]?.url }; if (x.lo > day.hi) { row.text = `until ${ended(x)}`; on.push(row); seen.add(name); } else if (x.hi < day.lo) { before.push(row); seen.add(name); } }
    const mine = new Map(); for (const x of births) { const [name, county, opened] = PLACE[x.place] ?? []; if (!name || (opened && opened > day.hi)) continue; if (!mine.has(name)) mine.set(name, { name, county, all: [] }); mine.get(name).all.push(x); }
    const unknown = []; for (const p of mine.values()) {
      const now = p.all.filter((y) => y.year === year), x = now.find((y) => y.n >= FEWEST) ?? now.find((y) => y.n === null && /^(Listed|Provides)/.test(y.status)), had = p.all.filter((y) => y.n >= FEWEST).map((y) => y.year), old = on.find((y) => y.name === p.name);
      if (x) { const what = /delivery$/.test(x.basis ?? "") ? "deliveries" : "births", text = x.n === null ? `${x.status.startsWith("Listed") ? "listed for births" : "labor and delivery"} in ${year}` : `${x.n.toLocaleString("en-US")} ${what} in ${year}`; if (old) old.text = `${text}, ${old.text}`; else if (!seen.has(p.name)) on.push({ name: p.name, county: p.county, text, url: x.url }); continue; }
      if (seen.has(p.name) || !had.length) continue;
      const none = (y) => y.n === null ? /^(Not in|Does not)/.test(y.status) : y.n < FEWEST, first = p.all.find((y) => y.year === p.all[0].year && !none(y)), till = p.all.filter((y) => y.year < year).at(-1);
      if (!now.length && !till && !first) continue; // the first table leaves it out: births began there later
      if (!now.length && !(till && none(till) && had.at(-1) < till.year)) unknown.push({ name: p.name, county: p.county, text: `only ${had[0]}${had.length > 1 ? ` to ${had.at(-1)}` : ""} on record`, url: p.all.find((y) => y.n >= FEWEST).url });
      else if (had.at(-1) < year) before.push({ name: p.name, county: p.county, ...ending(p.all) }); // the table for that year, or the last one before it, leaves it out, and it had births before
    }
    const own = STOPPED.find((x) => x[0] === home)[1], away = (x) => (x.county === own ? 0 : 1), sort = (a) => a.sort((x, y) => away(x) - away(y) || x.county.localeCompare(y.county) || x.name.localeCompare(y.name)); const news = READ[home], read = news && { ...cite.get(`${news[0]}|${news[1]}`), on: news[2] };
    return { read, when: ended(day.precision ? day : { ...day, precision: day.lo === day.hi ? "day" : "range" }), year, on: sort(on), before: sort(before), unknown: sort(unknown) };
  }
  const closings = CLOSINGS.map((c) => {
    const events = [...new Set(Object.values(c.ends).map((r) => r[0]))];
    const notices = steps.filter((x) => events.includes(x.event) && x.stage === "announcement" && x.lo)
      .map((x) => ({ ...x, hi: x.public && x.public >= x.lo && x.public < x.hi ? x.public : x.hi })); // a notice cannot be later than the day it was first reported
    const used = new Map(), lamps = {};
    for (const [s, ref] of Object.entries(c.ends)) {
      const end = step(ref), mine = notices.filter((x) => ["all", s].includes(x.service) && x.lo <= end.hi).sort((a, b) => a.lo.localeCompare(b.lo) || a.hi.localeCompare(b.hi));
      if (!mine.length) throw new Error(`no notice for ${c.id} ${s}`);
      const last = mine.at(-1), still = ref.length > 2 ? step([ref[0], ref[2]]) : last, day = { lo: later(later(end.lo, last.lo), still.lo), hi: end.hi }; // it was still running when the last notice was given
      const count = (w) => ({ word: { lo: w.lo, hi: w.hi }, lo: Math.max(0, n(day.lo) - n(w.hi)), hi: n(day.hi) - n(w.lo) });
      lamps[s] = { s, day, last: { ...count(last), from: from(last) }, first: { ...count(mine[0]), from: from(mine[0]) }, end: from(end), why: WHY[`${c.id}/${s}`]?.map((w) => (typeof w === "string" ? w : link(w[0], cite.get(`${w[1]}|${w[2]}`).url))), again: mine[0].lo !== last.lo ? n(last.lo) - n(mine[0].lo) : 0 };
      for (const x of new Set([mine[0], last, still, end])) for (const i of JSON.parse(x.source_ids || "[]")) { const y = cite.get(`${x.event}|${i}`); if (y) used.set(y.url, y); }
    }
    const gone = Object.entries(c.gone ?? {}).map(([s, ref]) => { const x = step(ref); return { s, text: ended(x), precision: x.precision, lo: x.lo, hi: x.hi, end: from(x) }; });
    for (const [s, ccn] of Object.entries(TABLED[c.id] ?? {})) { const x = lastTable(births.filter((y) => y.place === ccn)), src = { title: `Births by hospital, ${x.hi.slice(0, 4)}`, publisher: "Pennsylvania Department of Health", url: x.url }; gone.push({ s, text: x.text, precision: "range", lo: x.lo, hi: x.hi, end: [src] }); used.set(src.url, src); }
    for (const ref of Object.values(c.gone ?? {})) { const x = step(ref); for (const i of JSON.parse(x.source_ids || "[]")) { const y = cite.get(`${x.event}|${i}`); if (y) used.set(y.url, y); } }
    const last = Object.values(lamps).map((l) => l.day.hi).sort().at(-1);
    const b = lamps.maternity?.day ?? (HOME[c.id] && gone.find((x) => x.s === "maternity"));
    return { id: c.id, full: FULL[c.id], ran: ran([...events, ...Object.values(c.gone ?? {}).map((r) => r[0]).filter((e) => !/^maternity/.test(e))]), elsewhere: b ? elsewhere(b, HOME[c.id]) : null, closed: last, year: last.slice(0, 4), name: c.name.replace("|", " "), lines: c.name.split("|"), lamps, gone, sources: [...new Map([...used.values()].map((x) => [`${x.title}|${x.publisher}`, x])).values()] };
  });
  const undated = Object.entries(UNDATED).map(([e, name]) => { const x = steps.find((y) => y.event === e && y.stage === "service_change"); return { id: e, name, year: x.lo.slice(0, 4), lo: x.lo, hi: x.hi, text: ended(x), end: from(x) }; }).sort((a, b) => b.year - a.year || a.name.localeCompare(b.name));
  return { closings, undated };
}
