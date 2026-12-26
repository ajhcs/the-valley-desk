import names from "../../scripts/regional-data/institution-identity/hospital-names.json" with { type: "json" };
import type { CommonsDb } from "./commons";
import { countyNames, countyState } from "./commons-query";

export type ListedSite = { location: string; county_fips: string; source_page?: string };
export type Reporter = {
  id: string; name: string; basis: "listed_location" | "reporting_number";
  location: string | null; county_fips: string | null;
};

// Only use complete reviewed hospital names. A city or a former Medicare label
// can describe a different campus. The current profile must confirm this name.
const titleKey = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/['’]/g, "").replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
  .replace(/\bhealthcare\b/g, "health care").replace(/\bhosp\b/g, "hospital").replace(/\bmt\b/g, "mount")
  .replace(/\b(?:phila|philly)\b/g, "philadelphia").replace(/\bmed ctr\b/g, "medical center");
// Selected short forms can stand on their own as names of institutions.
const shortForms = new Set(["CHOP", "HUP", "Cooper Hospital", "Temple Hospital", "Rothman Hospital",
  "Penn Presbyterian", "Virtua Mount Holly", "Virtua Willingboro", "Jefferson Stratford",
  "Jefferson Northeast", "Jefferson Center City", "Einstein Philadelphia", "Einstein Montgomery",
  "RWJ Hamilton", "Kindred Philadelphia", "Shriners Philadelphia", "Select Willingboro", "Kessler Marlton",
  "Bryn Mawr Rehab", "Wills Eye", "Inspira Mullica Hill", "Holy Redeemer", "Mercy Fitzgerald",
  "St. Luke's Upper Bucks", "St. Mary Rehab", "Virtua Lourdes", "Capital Hopewell",
  "ChristianaCare West Grove", "Encompass Concordville", "Horsham Clinic"]);
const priceNames = new Map<string, string[]>();
for (const [ccn, row] of Object.entries(names.hospitals)) {
  const keys = [row.name];
  if (row.short && shortForms.has(row.short)) keys.push(row.short);
  for (const key of new Set(keys.map(titleKey))) priceNames.set(key, [...priceNames.get(key) ?? [], "facility:" + ccn]);
}

type FilingLink = {
  generation: number; revision: string; id: string; name: string; short_name: string | null;
  file_id: string | null; source_id: string | null; campuses: string | null;
};

// Match both directions in the same release. A reporting number can have
// multiple price files, and a transplant program can share an abbreviation.
async function reportingFiles(db: CommonsDb, key: string | undefined, ids: string[]) {
  const { results } = await db.prepare(
    "SELECT u.generation,u.revision,h.id,json_extract(h.body,'$.name') AS name,json_extract(h.body,'$.short_name') AS short_name," +
    " json_extract(h.body,'$.covers.campuses') AS campuses,p.id AS file_id,json_extract(p.body,'$.source_id') AS source_id" +
    " FROM commons_unified_release u CROSS JOIN json_each(?) k" +
    " CROSS JOIN commons_entities h ON h.generation=u.generation AND h.kind='hospital' AND h.id=k.value" +
    " LEFT JOIN json_each(h.body,'$.price_files') j ON 1" +
    " LEFT JOIN commons_entities p ON p.generation=u.generation AND p.kind='price-file' AND p.id=json_extract(j.value,'$.id')" +
    " AND json_extract(p.body,'$.id')=p.id AND json_extract(p.body,'$.hospital.id')=h.id" +
    " AND json_extract(p.body,'$.ccn')=json_extract(h.body,'$.ccn')" +
    " AND json_extract(p.body,'$.hospital.ccn')=json_extract(h.body,'$.ccn')" +
    " AND json_extract(p.body,'$.hospital.in_region')=1 AND json_extract(p.body,'$.hospital_closed') IS NULL" +
    " WHERE u.id=1 AND json_extract(h.body,'$.id')=h.id AND 'facility:'||json_extract(h.body,'$.ccn')=h.id" +
    " AND json_extract(h.body,'$.status')='open' AND json_extract(h.body,'$.closed') IS NULL" +
    " ORDER BY h.id,p.id"
  ).bind(JSON.stringify(ids)).all<FilingLink>();
  const hospital = results[0];
  if (!hospital || results.some(v => v.id !== hospital.id || v.name !== hospital.name) ||
      key !== undefined && ![hospital.name, hospital.short_name ?? ""].some(v => titleKey(v) === key)) return;
  const sources = new Map<string, string>();
  for (const { file_id, source_id } of results) if (file_id && source_id) sources.set(file_id, source_id);
  return { hospital: { id: hospital.id, name: hospital.name }, sources, release: hospital };
}

// Search questions need an explicit request for public charges. Reject
// every extra payer, procedure, date, comparison or unverified place.
const requestWords = new Set((
  "where wheres what whats which who how can could i you please do does it its have has the a an for of by from at on to me there " +
  "own all public posted published online available downloadable original link url page view see look looking up through point " +
  "show find get download access open help publish post posts publishes list lists file files sheet sheets data table spreadsheet " +
  "machine readable standard price prices pricing charge charges chargemaster chargemasters master transparency mrf hospital " +
  "is are want need with out their read put puts pls complete full copy raw belongs"
).split(" "));
const requestPattern = /\b(?:prices|charges|chargemasters?|charge master|(?:standard|posted|published|machine readable) charges?|(?:price|pricing|charge|standard charges?) (?:lists?|files?|sheets?|spreadsheet|data|transparency|table)|list of (?:standard |hospital )?(?:charges|prices)|machine readable files?|mrf)\b/;
// Philadelphia is the only local city with the same boundary as its county.
// Keep state and county qualifiers instead of treating them as name tokens.
const region = new Map(Object.entries(countyNames).map(([id, name]) => [name.toLowerCase() + " county", id]));
region.set("philadelphia", "42101");
const geography = new RegExp("\\b(?:in )?(" + [...region.keys(), "pa", "nj", "pennsylvania", "new jersey"].join("|") + ")\\b");
const priceTerm = /\b(?:pric(?:e|es|ing)|charges?|chargemasters?|mrf|machine[- ]readable)\b/i;
type PriceRequest = { key: string; location?: string; city?: string };
function priceQuestion(text: string, inDirectory: boolean, choices?: readonly string[]): PriceRequest | undefined {
  let qualified: PriceRequest | undefined;
  // Keep the name intact, including terms such as "County Hospital".
  for (const phrase of new Set([text, text.replace(/['’]s\b(?!.*['’]s\b)/i, "")])) {
    const padded = " " + titleKey(phrase) + " ";
    for (const key of choices ?? priceNames.keys()) {
      const term = " " + key + " ";
      if (!padded.includes(term)) continue;
      const residual = padded.replace(term, " ").trim();
      if (/\bpennsylvania hospital\b/.test(residual)) continue;
      const place = geography.exec(residual)?.[1];
      const location = place === "new jersey" ? "nj" : place === "pennsylvania" ? "pa" : place;
      const rest = residual.replace(geography, "").replace(/\s+/g, " ").trim();
      if (!rest && inDirectory) return { key, location };
      if (/\bhospital (?:of|for|at)\b/.test(rest)) continue;
      const disclosure = requestPattern.test(rest);
      if (!disclosure && !inDirectory) continue;
      const extra = rest.split(" ").filter(w => !requestWords.has(w));
      if (!extra.length && disclosure) return { key, location };
      // Tentatively retain a town immediately after the name. An exact
      // campus always wins. A price file and the live profile must both
      // verify the same site before we accept this additional qualifier.
      if (!choices && extra.length && extra.length <= 5 && !extra.some(w => /\d/.test(w))) {
        const city = extra.join(" ").replace(/^in /, "");
        if (!disclosure && rest !== city && rest !== "in " + city) continue;
        if (padded.includes(term + city + " ") || padded.includes(term + "in " + city + " "))
          qualified = { key, location, city };
      }
    }
  }
  return qualified;
}

// If the wording asks for a disclosure but the site cannot be verified,
// keep a way into the directory. Never preselect a hospital or county here.
export function requestsPriceFile(text: string) {
  const q = titleKey(text);
  return /\b(?:chargemasters?|charge master|standard charges|machine readable files?|price transparency|(?:price|pricing|charge|rates?) (?:lists?|files?|sheets?|data|spreadsheet)|list of (?:hospital )?(?:charges|prices)|mrf)\b/.test(q)
    && !/\b(?:no|not|never|except|excluding|exclude|insurers?|payers?|estimates?|parking|drugs?|bills?|insurance)\b/.test(q);
}

// A reporting number can have several campus files. Use the search index to
// find candidates. Verify one complete location in the current filing before
// linking. State and county belong to that location, not the full-text query.
async function campusQuestion(db: CommonsDb, text: string, inDirectory: boolean) {
  const key = titleKey(text.replace(/['’]s(?=\s+(?:posted\s+|standard\s+)?(?:prices?|charges?|pricing|mrf)\b)/i, ""));
  if (!inDirectory && !requestPattern.test(key)) return;
  const terms = key.replace(geography, "").split(" ").filter(w => !requestWords.has(w) && w !== "and" && w.length > 1);
  if (terms.length < 2 || terms.length > 6 || terms.some(w => /\d/.test(w))) return;
  const { results } = await db.prepare(
    "SELECT u.generation,u.revision,p.id,p.body FROM commons_unified_release u" +
    " CROSS JOIN commons_entities p ON p.generation=u.generation AND p.kind='price-file'" +
    " WHERE u.id=1 AND p.id IN (SELECT DISTINCT id FROM commons_search WHERE commons_search MATCH ?" +
    " AND generation=(SELECT generation FROM commons_unified_release WHERE id=1) AND kind='price-file' LIMIT 13)"
  ).bind(terms.map(w => '"' + w + '"').join(" ")).all<{ generation: number; revision: string; id: string; body: string }>();
  if (results.length > 12) return;
  const matches = [];
  for (const row of results) {
    const file = JSON.parse(row.body) as { hospital?: { id: string }; locations?: ListedSite[] };
    if (!file.hospital?.id) continue;
    for (const site of file.locations ?? []) {
      const siteName = titleKey(site.location);
      const alternatives = [siteName];
      const shorter = siteName.replace(/ hospital$/, "");
      if (/^(?:jefferson|virtua) /.test(shorter)) alternatives.push(shorter);
      const match = priceQuestion(text, inDirectory, alternatives);
      if (match) matches.push({ ...match, reporter: file.hospital.id, file: row.id, siteName, release: row });
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
}

export async function priceCandidates(db: CommonsDb, text: string, inDirectory: boolean) {
  if (!inDirectory && !priceTerm.test(text)) return;
  const request = priceQuestion(text, inDirectory);
  const campus = request && !request.city ? undefined : await campusQuestion(db, text, inDirectory);
  const named = campus ? undefined : request;
  const ids = campus ? [campus.reporter] : named && priceNames.get(named.key);
  if (!ids) return;
  const linked = await reportingFiles(db, named?.key, ids);
  if (!linked?.sources.size) return;
  if (campus && (campus.release.generation !== linked.release.generation || campus.release.revision !== linked.release.revision)) return;
  const where = named?.location ?? campus?.location;
  const city = named?.city;
  const requested = campus ? [campus.file] : [...linked.sources.keys()];
  const siteName = campus?.siteName ?? titleKey(linked.hospital.name);
  type Campus = { name: string; city: string | null; county_fips: string; kind: string; relationship?: string };
  const places: Campus[] = city && linked.release.campuses ? JSON.parse(linked.release.campuses) : [];
  const counties = places.filter(p => p.kind === "campus" && p.relationship !== "shared-price-file"
    && titleKey(p.name) === siteName && titleKey(p.city ?? "") === city).map(p => p.county_fips);
  if (city && !counties.length) return;
  const match = (locations: ListedSite[], county: string): Reporter | undefined => {
    const namedSites = locations.filter(l => titleKey(l.location) === siteName);
    const eligible = ({ county_fips: fips }: ListedSite) => (!county || fips === county) && (!city || counties.includes(fips))
      && (!where || (region.has(where) ? fips === region.get(where) : countyState(fips).toLowerCase() === where));
    const site = namedSites.find(eligible);
    if (!site && (campus || city || namedSites.length || !locations.some(eligible))) return;
    return { ...linked.hospital, basis: site ? "listed_location" : "reporting_number",
      location: site?.location ?? null, county_fips: site?.county_fips ?? null };
  };
  return { ...linked, requested, where: where ?? city, match };
}
