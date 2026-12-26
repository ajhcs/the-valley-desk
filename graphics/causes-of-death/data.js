// Causes, the bands they are drawn in, and the counts for one place. A withheld count is never zero.
// A cause has one name and no shorter one: "Flu" would leave out pneumonia, "Overdose" the word accidental, and "Lung" could be either of two causes.
import { gap, atLeast } from "../shared/evidence.js";
export const WITHHELD = gap("withheld"), UNLISTED = gap("na", "not listed"), NONE = gap("na", "one district");
/** From the floor up. Cancer is the only cause the City splits further. `city` is another name a reader may type. */
export const BANDS = [
  { hue: 1, causes: [{ id: "heart", name: "Heart disease", file: "Heart disease", city: "Heart disease" }, { id: "stroke", name: "Stroke", file: "Stroke", city: "Cerebrovascular diseases" }] },
  { hue: 2, causes: [{ id: "cancer-other", name: "Other cancers", rest: true, says: "Other cancers, with withheld lung and colorectal counts" }, { id: "lung", name: "Lung cancer", file: "Lung cancer", city: "Lung cancer" }, { id: "colorectal", name: "Colorectal cancer", file: "Colorectal cancer", city: "Colorectal cancer" }] },
  { hue: 0, causes: [{ id: "other", name: "Everything else", rest: true, says: "Everything else, with withheld counts" }] },
  { hue: 5, causes: [{ id: "diabetes", name: "Diabetes", file: "Diabetes", city: "Diabetes" }, { id: "kidney", name: "Kidney disease", file: "Kidney disease" }, { id: "sepsis", name: "Sepsis", file: "Sepsis" }] },
  { hue: 3, causes: [{ id: "clrd", name: "Chronic lung disease", file: "Chronic lower respiratory diseases", city: "Chronic lower respiratory diseases" }, { id: "flu", name: "Flu and pneumonia", file: "Influenza and pneumonia" }] },
  { hue: 4, causes: [{ id: "overdose", name: "Accidental overdose", file: "Drug overdose (unintentional)", city: "Drug overdoses" }, { id: "homicide", name: "Homicide", file: "Homicide" }] },
  { hue: 6, causes: [{ id: "covid", name: "COVID-19", file: "COVID-19", city: "COVID-19" }] },
];
export const CELLS = BANDS.flatMap((b) => b.causes.map((c) => ({ ...c, hue: b.hue })));
/** All cancers is a choice of three cells, not a cell of its own. */
export const CAUSES = [...CELLS.slice(0, 2), { id: "cancer", name: "All cancers", file: "Cancer", city: "Cancer", hue: 2, parts: ["cancer-other", "lung", "colorectal"] }, ...CELLS.slice(2)];
export const cause = (id) => CAUSES.find((c) => c.id === id);
export const partsOf = (id) => cause(id).parts ?? [id];
/** The layers of a year from the floor up: the chosen cause alone, as wide as the year, then the other bands without it. */
export const layers = (sel) => { const mine = partsOf(sel); return [CELLS.filter((c) => mine.includes(c.id)), ...BANDS.map((b) => b.causes.filter((c) => !mine.includes(c.id)))].filter((l) => l.length); };
/** Named in the City's file and drawn inside a remainder. */
export const INSIDE = { "cancer-other": ["Pancreatic cancer", "Breast cancer", "Prostate cancer"], other: ["Other unintentional injuries (excluding drug overdose and motor vehicle crashes)", "Suicide", "Alzheimers disease", "Chronic liver disease and cirrhosis", "Motor vehicle crashes", "HIV"] };
export const said = { "Other unintentional injuries (excluding drug overdose and motor vehicle crashes)": "Other accidental injuries", "Alzheimers disease": "Alzheimer’s disease", "Chronic liver disease and cirrhosis": "Liver disease and cirrhosis" };

/** Two tables of the City: its count of the whole city, which withholds nothing, and its count for each of 18 districts, which withholds counts under 10. */
export function book(rows, citywide) {
  const at = new Map(), years = [...new Set(rows.map((r) => r.y))].sort(), early = new Set(rows.filter((r) => r.early).map((r) => r.y)), memo = new Map(), soon = new Set(citywide.filter((r) => r.early).map((r) => r.y));
  const put = (k, n, held) => { const x = at.get(k) ?? { n: 0, held: 0, of: 0 }; x.n += n ?? 0; x.held += held; x.of += 1; at.set(k, x); };
  for (const r of rows) for (const d of [r.d, "sum"]) put(`${r.y}|${r.c}|${d}`, r.n, r.held);
  for (const r of citywide) put(`${r.y}|${r.c}|`, r.n, 0);
  const file = (y, c, d = "") => at.get(`${y}|${c}|${d}`) ?? { n: 0, held: 0, of: 0 };
  const value = (x) => (!x.of ? UNLISTED : x.held === x.of ? WITHHELD : x.held ? atLeast(x.n) : x.n);
  /** { n, held, of, v }: v is a number, at least a number, or a gap. No district: the City's count of the whole city. "sum": the 18 districts added up. */
  function count(y, id, d = "") {
    const k = `${y}|${id}|${d}`; if (memo.has(k)) return memo.get(k); let x;
    const named = (ids) => ids.reduce((s, i) => s + file(y, cause(i).file, d).n, 0);
    if (id === "all") x = file(y, "All causes", d);
    else if (id === "cancer-other") x = { n: Math.max(0, file(y, "Cancer", d).n - named(["lung", "colorectal"])), held: 0, of: 1 };
    else if (id === "other") x = { n: file(y, "All causes", d).n - named(CAUSES.filter((c) => c.file && !["lung", "colorectal"].includes(c.id)).map((c) => c.id)), held: 0, of: 1 };
    else x = file(y, cause(id).file, d);
    x = { ...x, v: value(x) }; memo.set(k, x); return x;
  }
  return { years, early, count, file: (y, c, d) => { const x = file(y, c, d); return { ...x, v: value(x) }; }, city: (y, id) => { const x = count(y, id); return x.of ? x.n : null; }, cityEarly: (y) => soon.has(y) };
}
