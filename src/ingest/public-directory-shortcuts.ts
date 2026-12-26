import type { CommonsDb } from "../data/commons";
import { namedPriceFiles } from "../data/commons-hospital-prices";
import { graphicIndex, graphics } from "../data/commons-editions";
import { answers } from "../data/commons-answers";
import { starts } from "../data/commons-explorer";
import { countyFull, countyNames, countyState } from "../data/commons-query";
import { rankingMeta } from "../data/commons-units";
import names from "../../scripts/regional-data/institution-identity/hospital-names.json" with { type: "json" };

type Hit = { href: string; title: string; source: string };
const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "")
  .replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\bhealthcare\b/g, "health care").replace(/\b340 b\b/g, "340b");
const link = (view: string, title: string, source: string, params: Record<string, string> = {}): Hit =>
  ({ href: "/discover/data?" + new URLSearchParams({ view, ...params }), title, source });

// Match the complete question. Dropping a date, negation or qualifier can change the requested comparison.
const variants = new Map<string, RegExp>([
  ["county-health-rankings-2025/v147:rank", /^(?:(?:which county has |where is )?(?:the )?(?:highest |longest )?life expectancy(?: by county| rankings?| the highest)?|where do people live longest)$/],
  ["county-health-rankings-2025/v147:relate", /^(?:life expectancy (?:and|vs|versus) disability(?: prevalence)?|disability vs life expectancy)$/],
  ["series:health-care-pay:rank", /^(?:health care (?:pay|wages)|where do health care jobs pay the most)$/],
  ["dvrpc-2050-population-employment-forecasts/population:time", /^(?:2050 population(?: forecast)?|population (?:forecast|projections?) 2050)$/],
  ["pa-estimated-drug-overdose-deaths/any-drug-overdose-deaths:time", /^(?:overdose deaths in the five (?:pa|pennsylvania) counties|five pa counties overdose deaths)$/],
]);

function tools(q: string, research: boolean): Hit[] {
  for (const [title, params] of starts) {
    if (fold(title) !== q && !variants.get(params.a + ":" + params.chart)?.test(q)) continue;
    if (params.chart === "profile") break;
    const period = params.chart === "rank" && params.a && rankingMeta(params.a)?.sourceYears;
    return [link("explore", title, period ? "County Health Rankings · " + period : "County explorer",
      period ? { ...params, period: period.replaceAll("–", "-") } : params)];
  }
  const profile = starts.find(([, choice]) => choice.chart === "profile")?.[1];
  for (const [county, name] of Object.entries(countyNames)) {
    const state = countyState(county);
    const match = new RegExp(`^(?:how does )?(?:${name.toLowerCase()}(?: county)?(?: (?:${state.toLowerCase()}|${state === "PA" ? "pennsylvania" : "new jersey"}))?|${county})(?: compare)?$`);
    if (!match.test(q)) continue;
    return [link("explore", countyFull(county), "County profile and regional comparison", { ...profile, chart: "profile", county }),
      link("sites", "Health services in " + countyFull(county), "Regional site map", { map: "1", county })];
  }
  if (/^(?:where can i find )?(?:health services|service sites|health services map)$/.test(q))
    return [link("sites", "Health services", "Find a service by location")];
  if (research && /^(?:what are local researchers studying|(?:local )?research activity)$/.test(q))
    return [link("research", "What are local researchers studying?", "Regional research activity")];
  if (/^(?:hospital index|hospital directory|hospitals|hospital list)$/.test(q))
    return [link("hospital-index", "Hospitals", "Reporting hospitals and programs")];
  if (/^(?:hospital closures|hospital history|closed hospitals)$/.test(q))
    return [link("history", "Hospital history", "Dated changes to services and sites")];
  const prices = link("prices", "Hospital price files", "Search posted standard charges by hospital and file. Your bill can differ.");
  const rates = link("rate-schedules", "Inpatient rate schedules", "Compare one hospital’s and one insurer’s posted rates by stay code. The network match is unverified.");
  const drugs = link("drug-prices", "Hospital drug prices", "Compare hospital filings with Medicare Part B benchmarks by billing unit.");
  const topic = q.replace(/^(?:where can i (?:find|see)|can i (?:download|find)|show me|compare|download) /, "");
  if (/^hospital (?:prices|pricing|rates)$/.test(topic)) return [prices, rates, drugs];
  if (/^(?:(?:machine readable )?hospital (?:standard charges|charges|price transparency|(?:price|pricing) files?)|price files|the charges each hospital posts|which hospitals have searchable lists of standard charges)$/.test(topic)) return [prices];
  if (/^(?:(?:inpatient |insurer |payer )?rate schedules?|inpatient rates by ms drg|hospital vs payer rate schedules for admissions|hospital and insurer rates|do the hospital and insurer post the same rate for a stay)$/.test(topic)) return [rates];
  if (/^(?:(?:hospital |part b )?(?:drug|medicine|medication)s? (?:prices|pricing|costs)(?: with medicare| vs part b payment limits)?|negotiated drug prices at (?:local )?hospitals|what do hospitals charge for medicines compared with medicare)$/.test(topic)) return [drugs];
  if (/^340b (?:contract pharmacies|pharmacy contracts)(?: over time)?$/.test(topic))
    return [{ ...link("340b", "Pharmacy contracts by month", "Reported contracts and their dates"), href: "/discover/data?view=340b#network" }];
  if (/^which hospitals are registered for 340b$/.test(topic)) return [link("340b", "340B hospital registrations", "Participating hospitals", { entity: "hospital", registration: "participating" })];
  if (/^340b(?: (?:program|drug pricing(?: program)?|covered entities(?: by county)?|registrations?|hospitals|overview))?$/.test(topic))
    return [link("340b", "340B drug pricing program", "Registrations and contract pharmacies"),
      link("hospital-index", "Hospitals with 340B records", "Includes current, ended and future registrations", { has: "program_340b", show: "all" })];
  return [];
}

// Only match a full title or a bounded synonym. An extra place, period or
// qualifier can turn a historical comparison into a different question.
const answerTitles = new Map(answers.map(a => [fold(a.title), a]));
const graphicTitles = new Map(graphics.map(g => [fold(g.title), g.slug]));
const graphicTopics: [RegExp, string][] = [
  [/^(?:hospital )?(?:patient surveys?|patient experience|hcahps)$/, "patient-surveys"],
  [/^(?:30 day )?(?:hospital )?readmissions?$/, "readmissions"],
  [/^(?:hospital infections?|hospital infection rates?)$/, "infection-ratios"],
  [/^(?:hospital inspections?|medicare hospital inspections?)$/, "hospital-inspections"],
  [/^(?:hospital closures|hospital closing notices?|closed hospitals)$/, "hospital-closures"],
  [/^(?:hospital beds|licensed vs staffed beds)$/, "hospital-beds"],
  [/^(?:distance to maternity care|maternity ward distance)$/, "maternity-distance"],
  [/^(?:hospital emissions|hospital carbon emissions)$/, "hospital-emissions"],
  [/^(?:philadelphia )?life expectancy by (?:planning )?district$/, "district-life-expectancy"],
  [/^(?:philadelphia )?(?:drug )?overdose deaths by (?:planning )?district$/, "district-deaths"],
  [/^(?:overdose deaths by county|overdose peaks?|peak overdose deaths)$/, "peak-overdoses"],
  [/^(?:overdose deaths by residence|overdose counts)$/, "overdose-counts"],
];
const table = /^(?:acs )?(?:table )?c27016$/;
const poverty = /^(?:(?:uninsured|uninsurance|health insurance|insurance coverage) (?:and |below |in )?poverty|poverty (?:and |vs )?(?:uninsured|uninsurance|health insurance|insurance coverage)|(?:people )?(?:in|below) poverty without (?:health )?insurance)$/;
const emergency = /^(?:(?:er|ed|emergency(?: room| department)?) (?:visit |wait |waiting )?(?:times?|duration|length)|(?:er|ed|emergency room) waits?|how long did an emergency visit last|compare emergency departments)$/;
const pair = /^(?:hup (?:vs|versus|and) cooper|cooper (?:vs|versus|and) hup)$/;

function editions(q: string): Hit[] {
  const topic = q.replace(/^(?:show me|find|compare|where can i find) /, "");
  if (/^(?:(?:interactive|data|comparison) )?(?:graphics|charts and graphs)$/.test(topic))
    return [{ href: graphicIndex, title: "Interactive graphics", source: "Compare hospitals, counties and neighborhoods" }];
  if (/^(?:research questions|data answers|answers|research answers)$/.test(topic))
    return [{ href: "/discover/data/answers", title: "Research questions", source: "Dated answers, methods and downloads" }];

  const exact = answerTitles.get(topic);
  const answer = (slug: string) => answers.find(a => a.current.endsWith("/" + slug));
  let selected = exact;
  let county = "";
  if (!selected) {
    if (/^(?:cdc )?places (?:data |county )?(?:gaps|coverage|missing data|missing estimates|indicators)$/.test(topic))
      selected = answer("county-coverage");
    if (/^(?:(?:did|have) )?(?:philadelphia )?(?:unintentional )?(?:drug )?overdose deaths(?: go down| fall| decline| decrease| fallen| declined| decreased| trend)?(?: in philadelphia)?$/.test(topic))
      selected = answer("overdoses");
    if (poverty.test(topic) || table.test(topic)) selected = answer("poverty-insurance");
    if (topic.includes("poverty") || topic.includes("c27016")) for (const [fips, name] of Object.entries(countyNames)) {
      const tail = new RegExp(` (?:in )?${name.toLowerCase()}(?: county)?(?: (?:${countyState(fips) === "PA" ? "pa|pennsylvania" : "nj|new jersey"}))?$`);
      const question = topic.replace(tail, "");
      if (question !== topic && (poverty.test(question) || table.test(question))) {
        selected = answer("poverty-insurance");
        county = fips;
        break;
      }
    }
  }
  if (selected) {
    const href = selected.permanent + (county ? "?" + new URLSearchParams({ county }) + "#selection" : "");
    const source = [county && countyFull(county), county ? "Ages 19–64" : "Research question", selected.editionLabel].filter(Boolean).join(" · ");
    return [{ href, title: selected.title, source }];
  }

  const hospitals = topic.replace(/ (?:wait times?|(?:er|ed|emergency room) (?:visit |wait )?times?)$/, "");
  const slug = emergency.test(topic) || (pair.test(hospitals) && hospitals !== topic) ? "emergency-visits" :
    graphicTitles.get(topic) ?? graphicTopics.find(([pattern]) => pattern.test(topic))?.[1];
  const g = graphics.find(entry => entry.slug === slug);
  if (!g) return [];
  const source = slug === "emergency-visits" ?
    "HUP and Cooper · Historical medians from arrival to departure for nonpsychiatric patients sent home. Current waits can differ." :
    "Interactive graphic · " + g.topic;
  return [{ href: graphicIndex + "/" + g.slug, title: g.title, source }];
}

type Site = { id: string; name: string; city: string; county_fips: string; status: string };
type Card = {
  id: string; name: string; ccn: string | null; status: string; short_name?: string; names?: string[];
  closed?: { basis: string; label: string };
  covers?: { campuses: { site_id: string; name: string }[] };
  sites?: { site_id: string; name: string }[];
  program_340b?: { entity_id?: string; registrations?: { id_340b: string }[] };
};

// The reviewed name table supplies candidates only. Require a published card in the current
// generation, or a site in the public roster. Keep site and reporting identifiers distinct.
const candidates = Object.entries(names.hospitals).map(([ccn, row]) => ({
  id: "facility:" + ccn, keys: [row.name, row.short, row.cms_name].map(s => fold(s ?? "")),
}));
const matches = (text: string, q: string) => text === q || (q.includes(" ") && [q + " hospital", q + " medical center"].includes(text)) || (q.length >= 4 && text.startsWith(q + " ") && !q.includes(" ") && !/^(?:hospital|university|medical|health|childrens|saint|south|west|east|north)$/.test(q));

// Match only the vocabulary of one supported comparison. Keep extra scope
// (another payer, date, location, exclusion or personal bill) out of these hints.
async function namedPriceHints(db: CommonsDb, query: string): Promise<Hit[]> {
  const matched = await namedPriceFiles(db, query);
  if (!matched) return [];
  const hints = matched.files.map((f, i) => {
    const title = f.matched_hospital?.location ?? (f.locations.length === 1 ? f.locations[0]!.location : matched.hospital.name);
    const scope = f.matched_hospital?.basis === "listed_location" && fold(title) === fold(matched.hospital.name) ? "" : "Linked by reporting number to " + matched.hospital.name + ". ";
    const sites = f.locations.length > 1 ? f.locations.length + " listed locations. " : "";
    const date = f.updated ? "Updated " + f.updated + ". " : "";
    const caution = i === 0 ? "Posted charges can differ from your bill." : "";
    return { href: f.links.page, title: title + " · Posted charges",
      source: (scope + sites + date + caution).trim() };
  });
  if (hints.length && !matched.where && matched.hospital.name === "Chester County Hospital")
    hints.push(link("prices", "Files listing hospitals in Chester County", "Compare listed locations across the county.", { county: "42029" }));
  return hints;
}

function costHints(q: string): Hit[] {
  if (q.split(" ").length > 18 || !/\b(?:340b|hospitals?|jefferson)\b/.test(q)) return [];
  // A hospital name is not a validated file-directory filter. In particular
  // "Chester County Hospital" cannot be reduced to all Chester County files.
  if (/\b(?:county|philadelphia|philly) hospital\b/.test(q)) return [];
  const location = q.match(/\b(?:\w+ county|philly|philadelphia)\b/)?.[0];
  const county = location === "philly" || location === "philadelphia" ? "42101" :
    Object.keys(countyNames).find(fips => location === countyNames[fips]!.toLowerCase() + " county");
  const scope: Record<string, string> = county ? { county } : {};
  const region = county && location ? q.replace(location, " ") : q;
  const grouped = /\bby county\b/.test(region);
  if (grouped && (county || !/\b340b\b/.test(q))) return [];
  const text = region.replace(/\bby county\b/, "")
    .replace(/\binsurance compan(?:y|ies)\b/g, "insurer")
    .replace(/\b(?:id like|show me|can i|look up|i want to)\b/g, " ")
    .replace(/\b(?:a|an|the|how|what|which|do|does|is|are|its|to|of|at|from|in|that|and|for|with|by|across|between|find|see|compare|each|local)\b/g, " ")
    .replace(/\s+/g, " ").trim();
  const words = text.split(" ");
  const only = (pattern: RegExp) => words.every(word => pattern.test(word));
  if (/\b340b\b/.test(text)) {
    const program = (section: string, title: string, source: string) => {
      const hit = link("340b", title, source, scope);
      return [{ ...hit, href: hit.href + "#" + section }];
    };
    if (!county && !grouped && /\bmedicare\b/.test(text) && /\b(?:remedy|one time payments?)\b/.test(text) &&
        only(/^(?:340b|medicare|payments?|hospitals?|remedy|one|time)$/))
      return program("remedy", "One-time Medicare payments to 340B hospitals", "Nine counties · remedy for 2018 to 2022 payments");
    if (!county && !grouped && /\bregistrations?\b/.test(text) && /\b(?:starts?|started|began|ended|ends?)\b/.test(text) &&
        only(/^(?:340b|registrations?|starts?|started|began|ends?|ended|year|program)$/))
      return program("by-year", "340B registrations by year", "Starts and endings for all covered entities across the nine counties");
    // The ledger counts participating sites and contracts by parent county.
    // It cannot answer how many hospitals, clinics or pharmacies there are.
    const supported = /\bpharmacy\b/.test(text) ? /\bpharmacy (?:agreements?|contracts?)\b/.test(text)
      : /\b(?:sites?|places?|participation)\b/.test(text);
    if (supported &&
        only(/^(?:340b|many|sites?|places?|registered|participate|participating|participation|take|part|drug|discount|program|pharmacy|agreements?|contracts?|still|active|under|count|number)$/))
      return program("counties", "340B sites and contracts · " + (county ? countyFull(county) : "Nine counties"),
        "Participating sites and active contracts by county of the parent registration");
    return [];
  }
  if (/\bhospitals?\b/.test(text) && /\b(?:price (?:lists?|data|files?)|pricing files?|charges|chargemasters?)\b/.test(text) &&
      only(/^(?:where|hospitals?|price|pricing|files?|lists?|data|standard|charges|chargemasters?|original|publish|their|put|post|download|posted|published|online)$/))
    return [link("prices", "Hospital price files" + (county ? " · " + countyFull(county) : ""),
      "Find posted charges by publisher or campus. One file may cover several sites.", scope)];
  if (county) return [];
  if (/\bhospitals?\b/.test(text) && /\b(?:list|charge|post|posted|prices?|charges?)\b/.test(text) &&
      /\b(?:mris?|ct|x rays?|ultrasounds?|procedures?|services?|tests?)\b/.test(text) &&
      only(/^(?:where|hospitals?|same|different|list|charge|post|posted|prices?|charges?|mris?|ct|x|rays?|ultrasounds?|scans?|procedures?|services?|tests?)$/))
    return [link("prices", "Look up a service across hospital price files", "Choose the service lookup, then search by name or code. Availability varies by file.")];
  if (!/\bby hospitals?\b/.test(q) && /\b(?:insurers?|payers?|blue cross)\b/.test(text) && /\b(?:hospitals?|jefferson)\b/.test(text) &&
      /\b(?:inpatient|admissions?|stays?|admitted)\b/.test(text) && /\b(?:prices?|rates?|amounts?|numbers|posts?|posted)\b/.test(text) &&
      /\b(?:compare|vs|versus|difference|different|gap|match|between|far apart|example|same)\b/.test(q) &&
      only(/^(?:where|hospitals?|insurers?|payers?|jefferson|thomas|university|independence|blue|cross|rates?|prices?|amounts?|numbers|gap|difference|different|same|match|far|apart|give|lists?|posts?|posted|example|than|change|depending|on|youre|admitted|inpatient|care|admissions?|stays?|vs|versus)$/))
    return [link("rate-schedules", "One inpatient rate comparison",
      "Thomas Jefferson University Hospital and Independence Blue Cross by stay code. The network match is unverified.")];
  if (/\bhospitals? (?:infusion )?(?:drugs?|medications?|medicines?)\b|\bhospitals? negotiated .*\bdrugs?\b/.test(text) &&
      /\b(?:part b|medicare)\b/.test(text) && /\b(?:prices?|rates?|charges?|costs?|limits?)\b/.test(text) &&
      only(/^(?:hospitals?|prices?|rates?|charges?|costs?|negotiated|insurers?|infusion|drugs?|medicines?|medications?|medicare|part|b|payment|limits?|compared|vs|versus|against|have)$/))
    return [link("drug-prices", "Hospital drug prices", "Browse reported drugs and Medicare Part B benchmarks by billing unit. Availability varies by filing.")];
  return [];
}

async function hospitals(db: CommonsDb, query: string, q: string): Promise<Hit[]> {
  if (q.length < 2 || q.split(" ").length > 18) return [];
  const ids = candidates.filter(row => row.keys.some(key => matches(key, q))).map(row => row.id);
  const alias = query.toLowerCase().replace(/^ccn\s+/, "");
  // A roster is small (one row per licensed site or historical record). Read no evidence blobs.
  const sites = (await db.prepare("SELECT id,name,city,county_fips,status FROM hospital_coverage_sites ORDER BY id").all<Site>()).results;
  const exact = sites.filter(s => fold(s.name) === q || s.id.toLowerCase() === alias);
  const keys = [alias, ...exact.map(s => s.id.toLowerCase())];
  // The release index includes prior filing names. Require the complete supplied name on
  // the resulting card even when a token search supplies the candidate.
  const terms = q.split(" ").map(word => '"' + word + '"').join(" ");
  if (!ids.length && !exact.length && !/\d/.test(q)) {
    const found = await db.prepare(`SELECT id FROM commons_search WHERE commons_search MATCH ?
      AND generation=(SELECT generation FROM commons_unified_release WHERE id=1) AND kind='hospital' LIMIT 12`)
      .bind(terms).all<{ id: string }>();
    ids.push(...found.results.map(r => r.id));
    if (!ids.length) return [];
  }
  const cards = (await db.prepare(`SELECT id,body FROM commons_entities
    WHERE generation=(SELECT generation FROM commons_unified_release WHERE id=1) AND kind='hospital'
      AND id IN (SELECT value FROM json_each(?) UNION SELECT id FROM commons_aliases
        WHERE generation=(SELECT generation FROM commons_unified_release WHERE id=1)
          AND kind='hospital' AND alias IN (SELECT value FROM json_each(?))) ORDER BY id`)
    .bind(JSON.stringify(ids), JSON.stringify(keys)).all<{ id: string; body: string }>()).results
    .map(r => JSON.parse(r.body) as Card);
  const result: Hit[] = [];
  const checklists = new Set(exact.map(s => s.id));
  for (const c of cards) {
    const campuses = c.covers?.campuses ?? [];
    const registration = c.program_340b?.registrations?.find(r => r.id_340b.toLowerCase() === alias);
    const linked = [...campuses, ...(c.sites ?? [])];
    const isSite = linked.some(s => checklists.has(s.site_id));
    const isId = c.id.toLowerCase() === alias || (c.ccn &&
      [c.ccn, "provider:" + c.ccn, "reporter:cms-cost-report:" + c.ccn].some(id => id.toLowerCase() === alias));
    const labels = [c.name, c.short_name, ...c.names ?? [], ...linked.map(s => s.name)].map(name => fold(name ?? ""));
    if (registration && c.program_340b?.entity_id) {
      result.push(link("340b", c.name + " · 340B registration " + registration.id_340b, "Check the registration dates and status", { subject: c.program_340b.entity_id }));
      continue;
    }
    if (!isSite && !isId && !labels.some(key => matches(key, q))) continue;
    const status = c.closed?.label ? (c.closed.basis === "closed" ? "Closed " : "Medicare agreement ended ") + c.closed.label : c.status;
    const matched = linked.find(s => fold(s.name) === q || s.site_id.toLowerCase() === alias);
    const scope = !c.ccn ? "Site profile" : c.status === "unit" ? "Hospital unit" : campuses.length > 1 ? "Shared reporting profile for " + campuses.length + " campuses" +
      (matched ? ", including " + matched.name : "") : "Reporting profile";
    if (c.closed?.basis === "closed" && c.sites?.length === 1 && !isId)
      result.push(link("history", c.name + " · service history", status, { site: c.sites[0]!.site_id }));
    result.push(link("hospital", c.name, [scope, c.ccn && (c.status === "unit" ? "Unit code " : "Medicare number ") + c.ccn, status].filter(Boolean).join(" · "), { id: c.id }));
    for (const campus of campuses) checklists.add(campus.site_id);
  }
  for (const s of sites) {
    if (!checklists.has(s.id)) continue;
    const site = link("hospital-coverage", s.name, ["Site checklist", s.city, countyFull(s.county_fips), s.status].join(" · "), { county: s.county_fips, site: s.id });
    site.href += "#site-checklist";
    result.push(site);
  }
  if (result.length && sites.some(s => fold(s.city) === q))
    result.push(link("sites", "Regional service map", "Choose a location on the map. No area is selected.", { map: "1" }));
  return result;
}

// Look for named medicines only in hospital price comparisons. A filing cannot answer
// a personal coverage, bill or retail question. Require a complete indexed name.
async function drugPrices(db: CommonsDb, q: string): Promise<Hit[]> {
  if (!/\bhospitals?\b/.test(q) || !/\b(?:prices?|costs?|charges?|rates?)\b/.test(q)
    || /\b(?:not|no|except|exclude|only|retail|my|owe|refund|coupon|copay|bill|insurance|county|coverage|parking|\d{4})\b/.test(q)) return [];
  const terms = q.split(" ").filter(word => word.length >= 3 &&
    !/^(?:what|for|the|and|with|hospitals?|prices?|compare|against|across|costs?|charges?|rates?|medicare|how|cash|list)$/.test(word));
  if (!terms.length || terms.length > 12) return [];
  const match = terms.map(word => 'name:"' + word + '"').join(" OR ");
  const { results } = await db.prepare(`SELECT name,id FROM commons_search WHERE commons_search MATCH ?
    AND kind='drug' AND generation=(SELECT generation FROM commons_unified_release WHERE id=1) LIMIT 30`)
    .bind(match).all<{ name: string; id: string }>();
  const found = results.filter(r => (" " + q + " ").includes(" " + fold(r.name) + " "));
  const distinct = new Map(found.map(r => [r.id, r.name]));
  return [...distinct].slice(0, 4).map(([drug, name]) => link("drug-prices", name + " · " + drug,
    "Hospital filings and Medicare Part B benchmarks per billing unit", { drug }));
}

// A full comparison title can contain an institutional abbreviation such as
// Philadelphia VA. Resolve it before assigning state or county filters.
export function publishedShortcuts(query: string, research: boolean): Hit[] {
  const q = fold(query);
  const published = editions(q);
  return published.length ? [...tools(q, research), ...published] : [];
}

export async function shortcuts(db: CommonsDb, query: string, research: boolean) {
  const q = fold(query).replace(/^philly$/, "philadelphia");
  const saved = tools(q, research);
  if (saved.length) return saved;
  const named = await namedPriceHints(db, query);
  if (named.length) return named;
  const cost = costHints(q);
  if (cost.length) return cost;
  const drugs = await drugPrices(db, q);
  return drugs.length ? drugs : hospitals(db, query, q);
}
