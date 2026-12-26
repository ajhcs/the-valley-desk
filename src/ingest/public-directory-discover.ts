/**
 * Discovery across kinds for researchers: similar research for a record, the institutions and
 * counties most active for a search, and the institutions that most often share listings with
 * an institution. Every view is about groups and records, never about individual people.
 */
import { rows, rankedMatches, groupSample, readStoredSummary, type Institution, type Listing, type ResearchDb } from "./public-directory-research";
import { entityHref, type Names } from "./public-directory-entity";
import { count, html } from "./public-directory-ui";
import { isMember } from "./public-directory-institution-facts";
import { regionalListing } from "./regional-data-contract";

// Words too common in this corpus to tell two records apart. Matching on them makes the
// full-text ranking slow and the results generic.
const COMMON = new Set(
  `a about across after against all among an analysis and any approach are as assessment associated association at based
  be between beyond both but by care case cases cell cells characteristics clinical cohort comparison could data
  development disease diseases during effect effects efficacy evaluation evidence factors for from health high how
  human humans impact improve improving in into is it its large low management may method methods model models more
  new non not novel of on or our outcome outcomes over patient patients people population potential practice
  primary program prospective quality randomized rate rates related report research results retrospective review
  risk role safety series single studies study system systematic than that the their these this through to
  treatment trial trials two under use used using versus via vs was we what when which with within without years
  adult adults alliance among assessing center centers challenges characterization children consensus current
  determinants evaluating experience features findings guideline guidelines identification implications insights
  investigation lessons national outcomes perspective perspectives phase pilot recommendations standards statement
  strategies toward towards trends update updated insight multicenter observational protocol randomised versus`.split(/\s+/),
);

// Indexing check-tags and design labels that say nothing about the subject.
const GENERIC_TERMS = new Set(
  [
    "humans", "male", "female", "adult", "aged", "aged, 80 and over", "middle aged", "young adult", "adolescent", "child",
    "child, preschool", "infant", "infant, newborn", "animals", "mice", "rats", "retrospective studies", "prospective studies",
    "cohort studies", "cross-sectional studies", "follow-up studies", "risk factors", "treatment outcome", "united states",
    "pennsylvania", "philadelphia", "new jersey", "surveys and questionnaires", "time factors", "incidence", "prevalence",
  ],
);

const tokens = (text: string) => (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const distinctive = (word: string) => word.length >= 4 && !COMMON.has(word) && !/^\d+$/.test(word);

/**
 * A full-text query for records like this one: up to eight distinctive words, preferring words
 * that appear both in the title and in a specific subject term, then subject terms, then title words.
 * Returns nothing when the record has too little distinctive text to compare.
 */
export function similarMatch(title: string, terms: string[] = []): string | undefined {
  const titleWords = tokens(title).filter(distinctive);
  const termWords = terms
    .filter((t) => !GENERIC_TERMS.has(t.toLowerCase()))
    .flatMap(tokens)
    .filter(distinctive);
  const inTerms = new Set(termWords);
  // Subject terms name the subject more reliably than title wording, so they come before the
  // remaining title words.
  const ordered = [...titleWords.filter((w) => inTerms.has(w)), ...termWords, ...titleWords];
  const chosen = [...new Set(ordered)].slice(0, 8);
  return chosen.length >= 2 ? chosen.map((w) => `"${w}"`).join(" OR ") : undefined;
}

/** The text a record is compared on. */
export function similarText(item: Listing): { title: string; terms: string[] } {
  if (item.kind === "publication") return { title: item.record.title, terms: [...item.record.terms, ...(item.record.keywords ?? [])] };
  if (item.kind === "study") return { title: item.record.title, terms: item.record.conditions };
  if (item.kind === "dataset" || item.kind === "regional-data") return { title: item.record.title + " " + item.record.summary, terms: [] };
  const p = item.record;
  return { title: [p.name, p.purpose].filter(Boolean).join(" "), terms: p.topics ?? [] };
}

type Candidate = { id: string; kind: Listing["kind"]; record: string; work_id: string };

/** Names the words a stored list was ranked on. ops/similar_lists.py stores it beside the list. */
export async function similarKey(match: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(match)));
  return Array.from(bytes.subarray(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const bestMatches = (match: string) =>
  `SELECT rowid AS listing,rank AS score FROM research_search WHERE research_search MATCH ${match} ORDER BY rank LIMIT 24`;
const visibleMatches = `SELECT v.id,v.kind,v.record,v.work_id FROM best CROSS JOIN research_listings l ON l.rowid=best.listing
     CROSS JOIN research_visible v ON v.id=l.id ORDER BY best.score,best.listing`;
const liveCandidates = `WITH best AS MATERIALIZED (${bestMatches("?")}) ${visibleMatches}`;
// One statement reads the stored list or, without a current one for these words, ranks as above.
// An empty phrase matches nothing, so a stored list costs no search.
const storedCandidates = `WITH stored AS MATERIALIZED (
       SELECT s.best FROM research_similar_state t JOIN research_similar s ON s.words=?2
         AND s.listing=(SELECT rowid FROM research_listings WHERE id=?1) WHERE t.id=1 AND t.ready=1),
     best AS MATERIALIZED (
       SELECT j.value AS listing,j.key AS score FROM stored CROSS JOIN json_each(stored.best) j
       UNION ALL SELECT * FROM (${bestMatches(`(SELECT CASE WHEN EXISTS(SELECT 1 FROM stored) THEN '""' ELSE ?3 END)`)}))
     ${visibleMatches}`;

/** The visible listings among the 24 that best match the record's distinctive words, best first. */
export async function similarCandidates(db: ResearchDb, item: Listing): Promise<Candidate[]> {
  const { title, terms } = similarText(item);
  const match = similarMatch(title, terms);
  if (!match) return [];
  try {
    return await rows<Candidate>(db, storedCandidates, item.record.id, await similarKey(match), match);
  } catch (error) {
    // Migration 0061 is not applied yet.
    if (!/no such table:\s*(?:main\.)?research_similar/i.test(String(error))) throw error;
    return rows<Candidate>(db, liveCandidates, match);
  }
}

/**
 * Up to `limit` of the candidates, excluding the given ids (the record itself and its versions).
 * No kind fills more than four places.
 */
export function pickSimilar(item: Listing, candidates: Candidate[], exclude: string[], limit = 6): Listing[] {
  const { title } = similarText(item);
  const skip = new Set([item.record.id, ...exclude]);
  const perKind = new Map<string, number>();
  const works = new Set<string>();
  const titles = new Set([title.toLowerCase()]);
  const out: Listing[] = [];
  for (const row of candidates) {
    if (out.length >= limit) break;
    if (skip.has(row.id)) continue;
    const listing = { kind: row.kind, record: row.kind === "regional-data"
      ? regionalListing(row.id, row.record) : JSON.parse(row.record) } as Listing;
    const name = String(listing.kind === "project" ? listing.record.name : listing.record.title).toLowerCase();
    if (works.has(row.work_id) || titles.has(name) || (perKind.get(row.kind) ?? 0) >= 4) continue;
    works.add(row.work_id);
    titles.add(name);
    perKind.set(row.kind, (perKind.get(row.kind) ?? 0) + 1);
    out.push(listing);
  }
  return out;
}

export async function similarListings(db: ResearchDb, item: Listing, exclude: string[], limit = 6): Promise<Listing[]> {
  return pickSimilar(item, await similarCandidates(db, item), exclude, limit);
}

export { groupSample };

export type ActiveGroups = { institution: { value: string; n: number }[]; county: { value: string; n: number }[]; sampled: number };

/**
 * The institutions and counties recorded most often among the `groupSample` listings that best
 * match a search. Bounded so that a broad search costs the same as a narrow one.
 */
export async function activeGroups(db: ResearchDb, params: URLSearchParams, refs: Institution[]): Promise<ActiveGroups> {
  const search = rankedMatches(params, refs);
  if (!search) return { institution: [], county: [], sampled: 0 };
  const found = await rows<{ field: "institution" | "county" | "sampled"; value: string; n: number }>(
    db,
    `WITH m AS MATERIALIZED (
       SELECT v.id,v.group_id${search.matches} ORDER BY s.rank,l.id LIMIT ${groupSample})
     SELECT f.field,f.value,count(DISTINCT m.group_id) n FROM m JOIN research_facets f ON f.id=+m.id
     WHERE +f.field IN ('institution','county') GROUP BY f.field,f.value
     UNION ALL SELECT 'sampled','',count(*) FROM m`,
    ...search.args,
  );
  const pick = (field: "institution" | "county", limit: number) =>
    found.filter((r) => r.field === field).sort((a, b) => b.n - a.n || a.value.localeCompare(b.value)).slice(0, limit).map(({ value, n }) => ({ value, n }));
  return { institution: pick("institution", 8), county: pick("county", 5), sampled: found.find((r) => r.field === "sampled")?.n ?? 0 };
}

/** Institutions outside this one's own system that share the most listings with it. */
export async function partners(db: ResearchDb, institution: string, limit = 8) {
  type Partner = { partner: string; n: number };
  return (await readStoredSummary(db, async (guard) => {
    try {
      return await rows<Partner>(db, `
        SELECT partner,sum(n) n FROM (
          SELECT partner,n FROM research_summary_partners WHERE institution=?
          UNION ALL
          SELECT partner,n FROM research_summary_dataset_partners WHERE institution=?
            AND (SELECT enabled FROM dataset_visibility WHERE id=1)=1
        ) WHERE 1=1${guard} GROUP BY partner ORDER BY n DESC,partner LIMIT ?`,
        institution, institution, limit);
    } catch (error) {
      // A missing snapshot view must reach readStoredSummary's legacy checks.
      if (!/no such table:\s*(?:main\.)?(?:research_summary_dataset_partners|dataset_visibility)\b/i.test(String(error))) throw error;
      return rows<Partner>(db,
        `SELECT partner,n FROM research_summary_partners WHERE institution=?${guard} ORDER BY n DESC,partner LIMIT ?`, institution, limit);
    }
  })) ?? [];
}

/** On an institution page's About block: partner institutions outside its own system. */
export function partnerList(rows: { partner: string; n: number }[], names: Names) {
  if (!rows.length) return "";
  return `<section class="tally partners"><h2>Shares the most research with</h2><p class="tally-note">Other institutions on the same listings, not its own schools or hospitals.</p><ul>${rows
    .map((r) => `<li><a href="${html(entityHref("institution", r.partner))}">${html(names.institution(r.partner))}</a><span>${count(r.n)}</span></li>`)
    .join("")}</ul></section>`;
}

/**
 * A strip above a search's listings: the institutions, then counties, named most often among the
 * best matches. The first five show; the rest open under "more". Each link narrows the search.
 */
export function groupList(groups: ActiveGroups, names: Names, params: URLSearchParams, exact = false) {
  // One level: a school or hospital is counted in its university or health system.
  const leaders = groups.institution.filter((r) => !isMember(r.value));
  if (!leaders.length) return "";
  const within = (field: "institution" | "county", value: string) => {
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete(field);
    return `${entityHref(field, value)}?${next}`;
  };
  const sample = !exact && groups.sampled >= groupSample ? `the ${count(groupSample)} best matches` : `the ${count(groups.sampled)} matches`;
  const item = (field: "institution" | "county", r: { value: string; n: number }) => {
    const name = html(field === "county" ? names.county(r.value) + " County" : names.institution(r.value));
    // A second value in the same facet widens the search. These counts describe
    // co-occurrence within the current matches, so only link other facets.
    const label = params.getAll(field).some(Boolean) ? name : `<a href="${html(within(field, r.value))}">${name}</a>`;
    return `<li>${label} <span class="n">${count(r.n)}</span></li>`;
  };
  const rest = [...leaders.slice(5).map((r) => item("institution", r)), ...groups.county.map((r) => item("county", r))];
  return `<section class="groups-strip" aria-labelledby="groups-title"><h2 id="groups-title">Who works on this, among ${sample}:</h2><ul>${leaders
    .slice(0, 5)
    .map((r) => item("institution", r))
    .join("")}</ul>${rest.length ? `<details class="groups-more"><summary>more</summary><ul>${rest.join("")}</ul></details>` : ""}
    <p class="group-scope">Distinct ${params.get("kind") === "study" ? "studies" : "works"} per institution. A ${params.get("kind") === "study" ? "study" : "work"} can name several institutions.</p></section>`;
}

/**
 * One line above a filtered view's listings: the institutions named on the most of them, the
 * publications among them by year, and how many of those are open access. A search already names
 * its institutions in "Who works on this" and passes `leaders` false.
 */
export function insightLine(
  insight: { counts: { institution?: Map<string, number> }; years: Map<string, number>; open: number; publications: number },
  names: Names,
  { path, params, chosen, thisYear, leaders = true }: { path: string; params: URLSearchParams; chosen: string[]; thisYear: number; leaders?: boolean },
) {
  const top = [...(insight.counts.institution ?? [])]
    .filter(([id]) => !chosen.includes(id) && !isMember(id))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 4);
  const narrowed = (id: string) => {
    const next = new URLSearchParams(params);
    next.delete("page");
    next.set("institution", id);
    return path + "?" + next;
  };
  const years = Array.from({ length: 6 }, (_, i) => String(thisYear - 5 + i));
  const series = years.map((year) => insight.years.get(year) ?? 0);
  const peak = Math.max(1, ...series);
  const parts = [
    leaders && !chosen.length && top.length
      ? `<span><b>Most listings</b> · ${top.map(([id, n]) => `<a href="${html(narrowed(id))}">${html(names.institution(id))}</a> <span class="n">${count(n)}</span>`).join(", ")}</span>`
      : "",
    insight.publications > 2 && series.some(Boolean)
      ? `<span class="nowrap"><b>${years[0]}–${years.at(-1)!.slice(2)}</b> <span class="mini-bars" role="img" aria-label="Publications by year: ${years.map((year, i) => `${year}, ${count(series[i])}`).join("; ")}">${series
          .map((value, i) => `<i title="${years[i]} · ${count(value)}" style="--v:${Math.round((value / peak) * 100)}%"></i>`)
          .join("")}</span></span>`
      : "",
    insight.publications > 2 ? `<span>${count(insight.open)} of ${count(insight.publications)} publications have a free full-text link</span>` : "",
  ].filter(Boolean);
  return parts.length ? `<p class="insight">${parts.join("")}</p>` : "";
}
