// Named waters and the days on which the state took a sample there. A day counts once for a water, however many samples were taken.
import { q, COUNTIES } from "../shared/page.js";

export const TESTS = [
  ["any", "any test", 8191, "Any test"], ["bacteria", "bacteria", 4, "Bacteria"], ["lab", "lab chemistry", 1, "Lab chemistry"], ["field", "field chemistry", 2, "Field chemistry"],
  ["insects", "insects and small animals", 8, "Insects and small animals"], ["habitat", "stream habitat", 16, "Stream habitat"], ["algae", "harmful algae", 64, "Harmful algae"],
  ["fishtissue", "fish tissue", 32, "Fish tissue"], ["fish", "fish communities", 1024, "Fish communities"], ["plankton", "plankton", 256, "Plankton"], ["chlorophyll", "chlorophyll", 512, "Chlorophyll"],
  ["sediment", "sediment", 128, "Sediment"], ["periphyton", "algae on rocks", 2048, "Algae on rocks"], ["mussels", "mussels", 4096, "Mussels"],
].map(([id, word, bit, name]) => ({ id, word, bit, name }));
export const testOf = (id) => TESTS.find((t) => t.id === id);
const CATEGORY = { "Lab Chem": 1, "Field Chem": 2, Bacteria: 4, "Bug (MI)": 8, Habitat: 16, "Fish Tissue": 32, HABs: 64, Sediment: 128, Plankton: 256, "Chlorophyll-a": 512, "Fish Community": 1024, "Periphyton Community": 2048, Mussels: 4096 };
export const bitOf = (category) => CATEGORY[category] ?? 8192, kindName = (category) => TESTS.find((t) => t.id !== "any" && t.bit === bitOf(category))?.name ?? category;

/* ---------- days: whole numbers since 1970 ---------- */
export const dayOf = (t) => Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8)) / 864e5;
export const isoOf = (d) => new Date(d * 864e5).toISOString().slice(0, 10), fromIso = (t) => dayOf(t.replaceAll("-", ""));
export const yearOf = (d) => new Date(d * 864e5).getUTCFullYear(), monthOf = (d) => new Date(d * 864e5).getUTCMonth();
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const nice = (d) => { const t = new Date(d * 864e5); return `${MONTHS[t.getUTCMonth()].slice(0, 3)} ${t.getUTCDate()}, ${t.getUTCFullYear()}`; }, long = (d) => { const t = new Date(d * 864e5); return `${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}, ${t.getUTCFullYear()}`; };
export const inSeason = (d) => { const m = monthOf(d); return m >= 4 && m <= 8; };
/** Whole years and months between two days, as a person would count them. */
export function span(a, b) { const p = new Date(a * 864e5), r = new Date(b * 864e5); let m = (r.getUTCFullYear() - p.getUTCFullYear()) * 12 + r.getUTCMonth() - p.getUTCMonth(); if (r.getUTCDate() < p.getUTCDate()) m--; const y = Math.floor(m / 12), n = m % 12, w = (k, t) => (k ? `${k} ${t}${k === 1 ? "" : "s"}` : ""); return m < 1 ? w(b - a, "day") : [w(y, "year"), w(n, "month")].filter(Boolean).join(" "); }

/* ---------- names ---------- */
const WATER = /^((?:Lake [A-Z][a-z]+)|(?:[A-Z][A-Za-z.']+ )*?[A-Z][A-Za-z.']+ (?:River|Creek|Run|Lake|Reservoir|Brook|Canal|Hollow Run|Hollow))(?=$|,| \(| at | off | by | near | above | below |, | upstream| downstream| Upstream| NE | northeast|-30| Station| Bucks)/;
const SCHUYLKILL = /^(15F4 Schuylkill River|Schuylkill River |SCHUYLKILL RIVER (DOWN|UP)|DWS--Downstream\/Impacted( \(10 mi\)|:) Schuylkill Riv|FALLS BR$)/;
const SAME = { "SIlver Lake": "Silver Lake", "Stuble Lake": "Struble Lake", "Nockamixon Lake": "Lake Nockamixon", "Marsh Creek Reservoir": "Marsh Creek Lake", "VAN SCIVER LAKE": "Van Sciver Lake", "Van Sciver Lake": "Van Sciver Lake" };
const NOT = /^(UNT|Unnamed|UPS|DWS|UP |Between|Oil|Creek Rd|Retention|Darby Creek tidal|Quarry)/i;
export function waterName(raw) { if (SCHUYLKILL.test(raw)) return "Schuylkill River"; if (NOT.test(raw)) return null; const m = WATER.exec(raw)?.[1] ?? (/^(Rockledge|Macoby Creek) Branch$/.test(raw) ? raw : null); return SAME[raw] ?? SAME[m] ?? m; }
/** One river, though its sampled places lie far apart or one position is wrong in the file. */
const WHOLE = new Set(["Schuylkill River", "Delaware River", "Wissahickon Creek", "Tohickon Creek", "Skippack Creek", "West Branch Red Clay Creek", "Perkiomen Creek", "Neshaminy Creek", "Brandywine Creek", "French Creek"]);
const MID = { 42017: [40.34, -75.11], 42029: [39.97, -75.75], 42045: [39.92, -75.4], 42091: [40.21, -75.37], 42101: [40.01, -75.13] };
const far = (a, b) => Math.hypot((a[0] - b[0]) * 69.1, (a[1] - b[1]) * 52.9), slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const side = (at, c) => { const [m, n] = MID[c] ?? at, y = (at[0] - m) * 69.1, x = (at[1] - n) * 52.9; if (Math.hypot(x, y) < 4) return "central"; const k = Math.round(Math.atan2(y, x) / (Math.PI / 4)); return ["eastern", "northeastern", "northern", "northwestern", "western", "southwestern", "southern", "southeastern"][(k + 8) % 8]; };

export let waters = [], byId = new Map(), END = 0, totals = [];
export async function load() {
  const [rows, t] = await Promise.all([q("waters"), q("totals")]); totals = t; const groups = new Map();
  for (const r of rows) { const n = waterName(r.name), days = r.days.split(",").map((e) => { const [d, k] = e.split("."); return [d, +k]; }); for (const [d] of days) END = Math.max(END, dayOf(d)); if (!n) continue; if (!groups.has(n)) groups.set(n, []); groups.get(n).push({ ...r, days, at: r.lat === "" ? null : [r.lat, r.lon] }); }
  for (const [name, all] of groups) {
    // Streams that share a name are told apart by place: spots within four and a half miles of each other are one water. A sample whose position the data rejects (it lies outside its county) goes with the one stream of that name in its county, or stands alone.
    const left = new Set(all.filter((r) => r.at)), parts = []; if (WHOLE.has(name)) parts.push(all); else { while (left.size) { const g = [left.values().next().value]; left.delete(g[0]); for (const a of g) for (const b of [...left]) if (far(a.at, b.at) < 4.5) { left.delete(b); g.push(b); } parts.push(g); } if (parts.length < 2) parts.splice(0, parts.length, all); else for (const r of all.filter((x) => !x.at)) { const here = parts.filter((g) => g.some((x) => x.county === r.county)); if (here.length === 1) here[0].push(r); else parts.push([r]); } }
    const made = parts.map((g) => { const days = new Map(), count = {}; for (const r of g) { count[r.county] = (count[r.county] ?? 0) + r.days.length; for (const [d, k] of r.days) days.set(d, (days.get(d) ?? 0) | k); } const c = Object.entries(count).sort((a, b) => b[1] - a[1])[0][0], at = g.filter((r) => r.at); return { name, raw: [...new Set(g.map((r) => r.name))], days, county: c, counties: Object.keys(count), at: at.length ? [0, 1].map((i) => at.reduce((s, r) => s + r.at[i], 0) / at.length) : null, spots: g.filter((r) => r.at).map((r) => `${r.lat}|${r.lon}`), lost: new Set(g.filter((r) => !r.at).map((r) => r.county)), split: parts.length > 1 }; });
    for (const w of made) { const twin = w.at && made.filter((o) => o.county === w.county).length > 1; w.part = !w.split ? "" : twin ? `${side(w.at, w.county)} ${COUNTIES[w.county]} County` : `${COUNTIES[w.county]} County`; }
    for (const w of made.filter((x) => x.at && made.some((o) => o !== x && o.part === x.part))) w.part += ` near ${w.at[0].toFixed(2)}, ${w.at[1].toFixed(2)}`;
    for (const w of made) { w.full = w.part ? `${name}, ${w.part}` : name; w.id = slug(w.full); w.list = [...w.days].map(([t2, k]) => ({ t: t2, d: dayOf(t2), k })).sort((a, b) => a.d - b.d); waters.push(w); byId.set(w.id, w); }
  }
}
/** January 1 stands for the day on the 150 fish samples for which the state gives only a year; no other sample is dated January 1. */
const vague = (e, bit) => e.t.endsWith("0101") && (e.k & bit) === (e.k & bit & 32);
const seen = new Map();
/** Days of one water and one test: { days, vague: years with no day, months, season, gaps }. */
export function record(id, test) {
  const key = `${id}/${test}`; if (seen.has(key)) return seen.get(key);
  const w = byId.get(id), bit = testOf(test).bit, hit = w.list.filter((e) => e.k & bit), v = hit.filter((e) => vague(e, bit)).map((e) => +e.t.slice(0, 4)), days = hit.filter((e) => !vague(e, bit)).map((e) => e.d), months = Array(12).fill(0); for (const d of days) months[monthOf(d)]++;
  // A year without a day may have been sampled on any of its days, so it ends one stretch and begins the next.
  const marks = [...days.filter((d) => !v.includes(yearOf(d))).map((d) => [d, d, 1]), ...v.map((y) => [Date.UTC(y, 0, 1) / 864e5, Date.UTC(y, 11, 31) / 864e5, 0])].sort((a, b) => a[0] - b[0]), gaps = [];
  for (let i = 1; i < marks.length; i++) { const a = marks[i - 1][1], b = marks[i][0]; if (b - a >= 365) gaps.push({ a, b, sure: marks[i - 1][2] && marks[i][2] }); }
  const last = marks.at(-1); if (last && END - last[1] >= 365) gaps.push({ a: last[1], b: END, open: true, sure: last[2] });
  const out = { w, days, vague: v, months, season: days.filter(inSeason).length, gaps, longest: gaps.reduce((a, b) => (!a || b.b - b.a > a.b - a.a ? b : a), null), last: days.at(-1) ?? null, first: days[0] ?? null }; seen.set(key, out); return out;
}
/** The samples behind the days, one row for each day. */
const kept = new Map();
export async function samples(id) { if (!kept.has(id)) { const w = byId.get(id); kept.set(id, q("records", { names: w.raw }).then((rows) => (w.split ? rows.filter((r) => near(w, r)) : rows).map(clean)).catch((e) => { kept.delete(id); throw e; })); } return kept.get(id); }
const KIND = "(?:LCHEM|FCHEM|BACT|MI|HABT|FTISS|CYANO|SED|PLANK|CHLA|FCOMM|PCOMM|MSSL)", MORE = "(?:UNKNOWN|REACH|LOCAL|MICRO|GRAB)", FULL = new RegExp(`^(\\d{8}-\\d{4})-(.*?)-?(\\d{14}-${KIND}(?:-${MORE}(?:-\\d{5,7})?)?(?:~[2-9])?|${KIND}-${MORE})$`);
/** A browser may still hold an earlier table, whose IDs name the collector. Those are cut to our form before anything is shown; an ID in any other form is left out. */
export const shortId = (id) => { const m = FULL.exec(id); return m ? `${m[1]}-${m[3]}` : ""; };
const plain = (t) => t.toLowerCase().replace(/^\d{8}-\d{4}/, "").replace(/[^a-z0-9]/g, ""), letters = (t) => plain(t).replace(/\d/g, "");
export const clean = (r) => { if (!shortId(r.id)) return { ...r, id: "", loc: "" }; const login = FULL.exec(r.id)[2], said = plain(r.loc ?? ""); return { ...r, id: shortId(r.id), loc: login && said && (said === plain(login) || said === letters(login)) ? "" : r.loc }; };
const near = (w, r) => r.lat === null ? w.lost.has(r.county) : w.spots.includes(`${r.x}|${r.y}`);
export const placeOf = (r) => (r.loc || r.name).replace(/^[A-Z ]*MIGRATED SITE-/, "").replace(/^primarySITE-/, "Site ").trim();
/** Our sample IDs leave out the part of the state's that names the collector, so the link asks for any ID that has the rest. */
export const recordUrl = (id) => shortId(id) && `https://gis.dep.pa.gov/depgisprd/rest/services/CleanWater/WQDS_WaterSamples/MapServer/1/query?where=${encodeURIComponent(`SAMPLE_SID LIKE '${shortId(id).replace(/~\d+$/, "").replace(/^(\d{8}-\d{4})-/, "$1-%-").replaceAll("'", "''")}'`)}&outFields=*&returnGeometry=false&f=html`;
/** Eleven pairs of samples differ only in that part, so the state's page lists both. Same list as reviewed_pairs in the dataset's settings; a test compares them. */
const PAIRED = new Set(["19950720-0000-02040105000350-HABT-UNKNOWN", "19950720-0000-02040105000350-MI-UNKNOWN", "19991123-1200-02040205000137-MI-UNKNOWN", "20000509-1045-02040202000186-HABT-UNKNOWN", "20000509-1045-02040202000186-MI-UNKNOWN", "20000510-0156-02040203000262-MI-UNKNOWN", "20000801-1200-02040105000346-MI-UNKNOWN", "20000822-0156-02040203000262-MI-UNKNOWN", "20001227-1200-02040105000346-MI-UNKNOWN", "20011219-0156-02040203000262-MI-UNKNOWN", "20011219-1200-02040105000346-MI-UNKNOWN"]);
export const opensTwo = (id) => PAIRED.has(shortId(id).replace(/~\d+$/, ""));
