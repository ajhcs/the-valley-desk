import { q } from "../shared/page.js";
import { show, short, find, above, former } from "../shared/names.js";

/* The survey's own three answers, by the ending of Medicare's measure. */
const OFTEN = [["A_P", "“Always”"], ["U_P", "“Usually”"], ["SN_P", "“Sometimes” or “never”"]], SURE = [["Y_D_P", "“Yes, definitely”"], ["Y_SW_P", "“Yes, somewhat”"], ["N_P", "“No”"]], YES = [["Y_P", "“Yes”"], ["N_P", "“No”"]];
const ask = (stem, label, answers = OFTEN) => ({ stem, label, answers: answers.map(([end, word]) => [`${stem}_${end}`, word]) });
/** Nine topics. Each is the average of its own questions, as Medicare publishes it. */
export const TOPICS = [
  { id: "nurses", ...ask("H_COMP_1", "Nurses always communicated well"), parts: { nurserespect: ask("H_NURSE_RESPECT", "Nurses were always respectful"), nurselisten: ask("H_NURSE_LISTEN", "Nurses always listened"), nurseexplain: ask("H_NURSE_EXPLAIN", "Nurses always explained clearly") } },
  { id: "together", ...ask("H_COMP_9", "Staff always worked together"), parts: { informed: ask("H_INFORM_STAY", "Staff always knew about their care"), teamwork: ask("H_HSP_STAFF", "Staff always worked well together"), caregiver: ask("H_CARE_STAY", "Staff planned next steps with family", SURE) } },
  { id: "help", ...ask("H_COMP_3", "Help always came right away"), parts: { rightaway: ask("H_RIGHT_AWAY", "Help always came as soon as needed"), bathroom: ask("H_BATH_HELP", "Bathroom help always came in time") } },
  { id: "leaving", ...ask("H_COMP_6", "Told how to recover at home", YES), parts: { helpafter: ask("H_DISCH_HELP", "Asked about help after leaving", YES), written: ask("H_SYMPTOMS", "Given symptoms to watch, in writing", YES) } },
  { id: "medicines", ...ask("H_COMP_5", "Medicines always explained"), parts: { newmeds: ask("H_MED_FOR", "Always told what a medicine was for"), sideeffects: ask("H_SIDE_EFFECTS", "Side effects always explained") } },
  { id: "restful", ...ask("H_COMP_8", "Always quiet and restful"), parts: { quiet: ask("H_REST_QUIET_HSP", "Always quiet at night"), rest: ask("H_REST_ENV", "Always got the rest they needed"), recover: ask("H_REST_REC", "Staff helped them rest and recover", SURE) } },
  { id: "doctors", ...ask("H_COMP_2", "Doctors always communicated well"), parts: { docrespect: ask("H_DOCTOR_RESPECT", "Doctors were always respectful"), doclisten: ask("H_DOCTOR_LISTEN", "Doctors always listened"), docexplain: ask("H_DOCTOR_EXPLAIN", "Doctors always explained clearly") } },
  { id: "family", ...ask("H_SYMP_AFTER", "Family told what to watch for", SURE), parts: {} },
  { id: "clean", ...ask("H_CLEAN_HSP", "Room always clean"), parts: {} },
].map((t) => ({ ...t, kind: "topic", unit: "%", span: [30, 100], ticks: [30, 40, 50, 60, 70, 80, 90, 100] }));
/** What is known about the same hospitals from elsewhere, each on a scale of its own. */
export const FACTS = [
  { id: "returned", label: "Surveys returned", key: "response", unit: "%", span: [0, 60], ticks: [0, 20, 40, 60], when: "2025" },
  { id: "sepsis", label: "Recommended sepsis care", key: "SEP_1", unit: "%", span: [20, 100], ticks: [20, 40, 60, 80, 100], when: "2025" },
  { id: "unseen", label: "Left emergency unseen, 2024", key: "OP_22", unit: "%", span: [0, 12], ticks: [0, 3, 6, 9, 12], when: "2024" },
].map((f) => ({ ...f, kind: "fact", parts: {} }));
/** The two answers about the hospital as a whole. */
export const WHOLE = {
  recommend: { label: "Would definitely recommend", verb: "would definitely recommend it", noun: "recommending", answers: [["H_RECMND_DY", "“Definitely yes”"], ["H_RECMND_PY", "“Probably yes”"], ["H_RECMND_DN", "“Probably no” or “definitely no”"]] },
  rating: { label: "Rated it 9 or 10 of 10", verb: "rated it 9 or 10 of 10", noun: "a 9 or 10", answers: [["H_HSP_RATING_9_10", "9 or 10"], ["H_HSP_RATING_7_8", "7 or 8"], ["H_HSP_RATING_0_6", "0 to 6"]] },
};
/** Every row a page can open: a topic, one of its questions, or a fact. */
export const ASKED = new Map([...TOPICS, ...FACTS].flatMap((t) => [[t.id, { ...t, row: t.id }], ...Object.entries(t.parts).map(([id, p]) => [id, { ...t, ...p, parts: {}, id, row: t.id }])]));
/* Medicare's footnotes, for the hospitals whose survey is not published. */
const WHY = { 5: "no results for this period", 19: "outside the reporting programs", 1: "too few surveys", 15: "too few surveys" };
export const COUNTY = { 42017: "Bucks", 42029: "Chester", 42045: "Delaware", 42091: "Montgomery", 42101: "Philadelphia", 34005: "Burlington", 34007: "Camden", 34015: "Gloucester", 34021: "Mercer" };
const curl = (t) => t.replaceAll("'", "’");
const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

export async function load() {
  const [rows, other, sources, [span]] = await Promise.all([q("hospitals"), q("other"), q("sources"), q("span")]), more = new Map();
  for (const o of other) { if (!more.has(o.id)) more.set(o.id, {}); more.get(o.id)[o.m] = num(o.value); if (o.sample) more.get(o.id)[`${o.m}_n`] = num(o.sample); }
  const all = rows.map((r) => {
    const e = find(r.id), n = num(r.surveys), up = e ? above(e).filter((x) => x.relation !== "campus of") : [];
    const v = { ...JSON.parse(r.v), ...(more.get(r.id) ?? {}), response: num(r.response) };
    return { id: r.id, ccn: r.id.slice(9), known: !!e, cancer: !!r.cancer, name: curl(e ? show(e) : r.reported), short: curl(e ? short(e) : r.reported), system: up.map((x) => curl(show(x.to))).join(", "), was: e ? former(e) : [], reported: r.reported, county: COUNTY[r.county] ?? "", closed: r.status === "closed", n, why: n === null ? WHY[r.footnote] ?? "not published" : null, v };
  });
  return { all, heard: all.filter((x) => x.n !== null), sources, span };
}
export const valueOf = (x, it) => num(x.v[it.key ?? it.answers[0][0]]);
/** How closely two figures go together over the hospitals given: Pearson's r, the line through them, and r's range when any one hospital is left out. */
export function match(points) {
  const n = points.length; if (n < 10) return { n, r: null };
  let a = 0, b = 0, aa = 0, bb = 0, ab = 0; for (const [x, y] of points) { a += x; b += y; aa += x * x; bb += y * y; ab += x * y; }
  const r = (m, a, b, aa, bb, ab) => (m * ab - a * b) / Math.sqrt((m * aa - a * a) * (m * bb - b * b)), less = points.map(([x, y]) => r(n - 1, a - x, b - y, aa - x * x, bb - y * y, ab - x * y));
  const slope = (n * ab - a * b) / (n * aa - a * a); return { n, r: r(n, a, b, aa, bb, ab), low: Math.min(...less), high: Math.max(...less), slope, base: (b - slope * a) / n };
}
export const rankOf = (v, all) => { const over = all.filter((x) => x > v).length + 1, same = all.filter((x) => x === v).length > 1; return { n: over, text: `${same ? "tied " : ""}${over}${["th", "st", "nd", "rd"][over % 100 > 10 && over % 100 < 14 ? 0 : over % 10] ?? "th"}` }; };
