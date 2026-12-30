import { DirectoryQueryError } from "./public-directory-reads";
import { cachedProjection, type ProjectionCache } from "./public-projection-cache";
import type { PublicRegionalData } from "./regional-data-read";
import { datasetUseGuidance } from "./directory-use-guidance";
import { kindLedger, renderUseGuidance } from "./public-directory-ui";
import { regionalDataPath, regionalListing, type RegionalData, type RegionalProfile, type DirectoryAccess } from "./regional-data-contract";
import { pagingNote, useSnippets } from "./regional-data-use";
import { commonsDatasets } from "../data/commons-datasets";
import type { CommonsDb } from "../data/commons";
import {
  browsePath,
  counties,
  githubAccount,
  projectPath,
  type DirectoryProject,
  type DirectoryCatalog,
} from "./public-directory-data";
import {
  contactLink,
  copyRecordText,
  count,
  cardMeta,
  dateText,
  evidenceMark,
  externalLink,
  feedbackBlock,
  healthTopic,
  html,
  kindIcon,
  markedTitle,
  namedLinks,
  partialDate,
  partialDateText,
  projectRecord,
  recordBack,
  recordDetails,
  recordSectionHeading,
  regionalLabel,
  searchInput,
  timestamp,
  topicTag,
  whereItem,
} from "./public-directory-ui";
import { countyGlyph } from "./public-directory-glyph";
import { icon, type IconName } from "./public-directory-icons";
import institutionRegistry from "../content/public-directory-institutions.json";
import { groupedInstitutions } from "./public-directory-institution-facts";

/** Institution display names by reference ID, for listing cards that carry only IDs. */
const institutionNames = new Map((institutionRegistry as { id: string; name: string }[]).map((ref) => [ref.id, ref.name]));
const institutionLinks = (ids: string[]) =>
  ids.map((id) => `<a href="/discover/institution/${encodeURIComponent(id)}">${html(institutionNames.get(id) ?? id)}</a>`);

export const newPath = "/discover/new";
export const feedPath = "/discover/updates.xml";
export const publicationsApi = "/api/directory/publications";
export const pubPath = (id: string) => "/discover/publication/" + encodeURIComponent(id);
export const studiesApi = "/api/directory/studies";
export const studyPath = (id: string) => "/discover/study/" + encodeURIComponent(id);
export const studyId = /^NCT[0-9]{8}$/;
export const datasetsApi = "/api/directory/datasets";
export const datasetsPath = "/discover/datasets";
/** The regional data commons: the values inside the regional datasets, queried in one place. */
export const dataCommonsPath = "/discover/data";
export const datasetPath = (id: string) => "/discover/dataset/" + encodeURIComponent(id);
/** The identifier forms of the dataset contract; ops/load-research.py checks the same set. */
export const datasetId =
  /^(geo:GSE[0-9]+|bioproject:PRJ[A-Z]{2}[0-9]+|sra:[SED]RP[0-9]+|dbgap:phs[0-9]{6}|ega:EGA[SD][0-9]{11}|pride:PXD[0-9]{6}|arrayexpress:E-[A-Z]{4}-[0-9]+|pdb-set:(doi:10\.[0-9]{4,}\/\S+|pmid:[0-9]+|arxiv:\S+)|doi:10\.[0-9]{4,}\/[^A-Z\s]+)$/;
export const facetSlug = (name: string) =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu)
    ?.join("-") ?? "";
type SqlValue = string | number;
type ReadQuery = [sql: string, ...args: SqlValue[]];
export type QueryResult = { results: unknown[]; success?: boolean; meta?: { rows_read?: number; duration?: number } };
export type Prepared = {
  bind?(...args: SqlValue[]): Prepared;
  all(): Promise<QueryResult>;
};
export type ResearchDb = {
  /** Stable binding for sharing revision-checked state across request-local observers. */
  identity?: ResearchDb;
  projections?: ProjectionCache;
  prepare(sql: string): Prepared;
  batch?(statements: Prepared[]): Promise<QueryResult[]>;
};

function prepareRead(db: ResearchDb, [sql, ...args]: ReadQuery): Prepared {
  const prepared = db.prepare(sql);
  const query = args.length ? prepared.bind?.(...args) : prepared;
  if (!query) throw Error("Directory binding unavailable");
  return query;
}

function queryRows<T>(result: QueryResult): T[] {
  if (result.success === false) throw new DirectoryQueryError("error" in result ? result.error : undefined);
  if (!Array.isArray(result.results)) throw Error("Directory query unavailable");
  return result.results as T[];
}

export async function rows<T>(db: ResearchDb, sql: string, ...args: SqlValue[]): Promise<T[]> {
  return queryRows<T>(await prepareRead(db, [sql, ...args]).all());
}

/** A null query reserves an empty result in the returned tuple. */
export async function batchRows<T extends unknown[]>(
  db: ResearchDb,
  queries: { [K in keyof T]: ReadQuery | null },
): Promise<{ [K in keyof T]: T[K][] }> {
  const statements = queries.flatMap((query) => query ? [prepareRead(db, query)] : []);
  const results = db.batch ? await db.batch(statements) : await Promise.all(statements.map((statement) => statement.all()));
  if (results.length !== statements.length) throw Error("Directory batch unavailable");
  let index = 0;
  return queries.map((query) => query ? queryRows(results[index++]) : []) as { [K in keyof T]: T[K][] };
}

type LinkedPaper = { id: string; title: string };
export type Publication = {
  id: string;
  title: string;
  type: string;
  venue: string | null;
  published: string | null;
  doi?: string | null;
  pmid?: string | null;
  pmcid?: string | null;
  arxiv?: string | null;
  added: string;
  checked: string;
  topic: string;
  terms: string[];
  major_terms?: string[];
  keywords?: string[];
  /** Why a paper in PubMed has no headings. */
  indexing?: "awaiting" | "not indexed";
  issn_l?: string;
  funders?: string[];
  citations?: { count: number; source: string; checked: string };
  cites?: LinkedPaper[];
  cited_here?: { count: number; papers: LinkedPaper[] };
  notices?: { type: string; url: string }[];
  authors: { name: string; institutions?: string[] }[];
  author_count: number;
  institutions: string[];
  counties: string[];
  label: string;
  connection: string;
  source: string;
  url: string;
  open_access: { url: string | null; status?: string | null; license?: string | null } | null;
  projects: string[];
  published_as: string | null;
  preprint_of: string | null;
  retracted: boolean;
};
export type Institution = {
  id: string;
  name: string;
  aliases: string[];
  sites: { name: string; place: string; county: string; source: string; state?: string }[];
};
/** Registry detail stored apart from the listing, in research_study_details. */
export type StudyDetails = {
  age?: { min: string | null; max: string | null; min_years: number | null; max_years: number | null; groups: string[] };
  sex?: "ALL" | "FEMALE" | "MALE" | null;
  healthy_volunteers?: boolean | null;
  interventions?: { type: string; name: string }[];
  design?: Record<string, string>;
  start?: StudyDate | null;
  primary_completion?: StudyDate | null;
  completion?: StudyDate | null;
  why_stopped?: string | null;
  has_results?: boolean;
  collaborators?: { name: string; class: string }[];
  conditions_mesh?: string[];
  primary_outcomes?: string[];
  lead_regional?: { institution_ids: string[]; method: string; evidence: unknown } | null;
  stale_recruiting?: boolean;
  topic_assigned_by?: string | null;
};
export type StudyDate = { date: string; type: "ACTUAL" | "ESTIMATED" | null };
export type ClinicalStudy = StudyDetails & {
  id: string;
  title: string;
  type: string;
  status: string;
  phases: string[];
  first_posted: string | null;
  last_updated: string | null;
  conditions: string[];
  matching_sites?: ClinicalStudy["sites"];
  sites: { facility: string; city: string; state: string; zip: string; county: string; status: string | null;
    kind?: "placeholder" | "person" | "office"; display_name?: string }[];
  sponsor?: { name: string; class: string };
  enrollment?: { count: number; type: "ACTUAL" | "ESTIMATED" | null } | null;
  sites_total?: number;
  countries_total?: number;
  topic?: string | null;
  institutions: string[];
  counties: string[];
  label: "Verified";
  connection: string;
  source: string;
  url: string;
  added: string;
  checked: string;
};
export type Access = DirectoryAccess;
export type Dataset = {
  id: string;
  title: string;
  summary: string;
  data_type: string;
  access: Access;
  repository: string;
  accessions: string[];
  url: string;
  institutions: string[];
  counties: string[];
  label: string;
  connection: string;
  source: string;
  papers: string[];
  paper_provenance?: { paper: string; relation: "produced" | "linked" }[];
  topic: string;
  released: string | null;
  added: string;
  checked: string;
  size: string | null;
  format: string | null;
  license: string | null;
  /** Registration date, where the archive gives no release date. */
  registered?: string;
};
type RecordsByKind = { project: DirectoryProject; publication: Publication; study: ClinicalStudy; dataset: Dataset; "regional-data": RegionalData };
export type ListingKind = keyof RecordsByKind;
export type Listing<K extends ListingKind = ListingKind> = {
  [P in K]: { kind: P; record: RecordsByKind[P] };
}[K];
export const publicationTitle = (p: Pick<Publication, "title">) =>
  p.title.replace(/<\/?(?:em|strong|i|b|sub|sup)>/gi, "");
/** Catalogue display drops the closing period that bibliographic sources add to titles. */
/** PubMed wraps translated titles in square brackets; the catalogue shows the title without them. */
export const displayTitle = (p: Pick<Publication, "title">) =>
  publicationTitle(p).replace(/^\[([^[\]]+)\]\.?$/u, "$1").replace(/(?<![.\s])\.$/u, "");
const typeNames: Record<string, string> = {
  article: "Article",
  review: "Review",
  "clinical-trial-report": "Clinical trial report",
  editorial: "Editorial",
  "case-report": "Case report",
  letter: "Letter",
  "conference-abstract": "Conference abstract",
  preprint: "Preprint",
  "dataset-paper": "Data paper",
  other: "Publication",
};
export const publicationType = (type: string) =>
  typeNames[type] ?? (type ? type[0].toUpperCase() + type.slice(1).replaceAll("-", " ") : "Publication");

type CardOptions = {
  selectedInstitutions?: ReadonlySet<string>;
  projectDate?: "activity" | "original";
  localSites?: URLSearchParams;
};

const templates: {
  [K in ListingKind]: {
    name: string;
    plural: string;
    path: (id: string) => string;
    title: (record: RecordsByKind[K]) => string;
    card: (record: RecordsByKind[K], catalog: DirectoryCatalog, words?: string[], commons?: boolean, options?: CardOptions) => string;
  };
} = {
  project: {
    name: "Software project",
    plural: "Software projects",
    path: (id) => projectPath({ id }),
    title: (r) => r.name,
    card: (r, catalog, words, _commons, options) => projectRecord(catalog, r, words, options?.projectDate),
  },
  publication: {
    name: "Publication",
    plural: "Publications",
    path: pubPath,
    title: displayTitle,
    card: (r, _catalog, words, _commons, options) => publicationRecord(r, words, options?.selectedInstitutions),
  },
  study: {
    name: "Clinical study",
    plural: "Clinical studies",
    path: studyPath,
    title: (r) => r.title,
    card: (r, _catalog, words, _commons, options) => studyRecord(r, words, options?.localSites, options?.selectedInstitutions),
  },
  "regional-data": { name: "Regional data", plural: "Regional data", path: regionalDataPath, title: (r) => r.title, card: (r, _catalog, words, commons) => regionalDataCard(r, words, commons) },
  dataset: {
    name: "Dataset",
    plural: "Datasets",
    path: datasetPath,
    title: (r) => r.title,
    card: (r, _catalog, words, _commons, options) => datasetRecord(r, words, options?.selectedInstitutions),
  },
};
export const listingTitle = <K extends ListingKind>(item: Listing<K>) => templates[item.kind].title(item.record);
export const listingPath = (item: { kind: ListingKind; record: { id: string } }) =>
  templates[item.kind].path(item.record.id);
function card<K extends ListingKind>(item: Listing<K>, catalog: DirectoryCatalog, words?: string[], commons?: boolean, options?: CardOptions) {
  return templates[item.kind].card(item.record, catalog, words, commons, options);
}
export const fields = ["institution", "topic", "county"] as const;
/** Facets only datasets carry. Their filters appear on the datasets page. */
export const datasetFields = ["access", "datatype", "repository"] as const;
/** Single-value filters read from kind-specific public record fields. */
export const recordFieldsByKind = {
  project: ["language", "license", "owner"],
  publication: ["type"],
  study: ["status"],
  "regional-data": ["publisher", "granularity", "time_span"],
} as const;
export type Options = Record<(typeof fields)[number], Map<string, string>>;
export function institutionFor(refs: Institution[], value: string) {
  const key = facetSlug(value);
  return refs.find((ref) => [ref.id, ref.name, ...ref.aliases].some((name) => facetSlug(name) === key));
}
export function optionsFor(catalog: DirectoryCatalog, removed: Set<string>, refs: Institution[]): Options {
  const options: Options = { institution: new Map(), topic: new Map(), county: new Map() };
  const registryNames = new Set<string>();
  for (const ref of refs) {
    registryNames.add(facetSlug(ref.id));
    registryNames.add(facetSlug(ref.name));
    for (const alias of ref.aliases) registryNames.add(facetSlug(alias));
  }
  for (const entity of catalog.publishedEntities(removed, fields)) {
    if (entity.kind === "institution" && registryNames.has(facetSlug(entity.name))) continue;
    if (entity.kind !== "lab") options[entity.kind].set(entity.slug, entity.name);
  }
  for (const ref of refs) options.institution.set(ref.id, ref.name);
  for (const c of counties) options.county.set(facetSlug(c.name), c.name);
  return options;
}

export const pageNumber = (params: URLSearchParams) =>
  Math.max(1, Math.min(10000000, Number(params.get("page")) || 1) | 0);
export const dateBound = (value?: string | null) =>
  value && /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(value) ? value : "";
export const searchCountCap = 2000;

/** The study with its stored detail. Without the table or a row the study is as listed. */
export async function studyWithDetails(db: ResearchDb, study: ClinicalStudy): Promise<ClinicalStudy> {
  study = publicStudy(study);
  try {
    const [row] = await rows<{ record: string }>(db, "SELECT record FROM research_study_details WHERE id=?", study.id);
    if (!row) return study;
    const { id: _id, ...details } = JSON.parse(row.record) as StudyDetails & { id: string };
    return { ...details, ...study };
  } catch (error) {
    if (error instanceof Error && /no such table: (?:main\.)?research_study_details\b/i.test(error.message)) return study;
    throw error;
  }
}

function searchSource(params: URLSearchParams, refs: Institution[], cap = searchCountCap, indexedRecruiting = false) {
  const chosen: Record<string, string[]> = {};
  const where: string[] = [];
  const args: string[] = [];
  // The same filters written against the listing row `l`, for the relevance-ordered page.
  const ranked: string[] = [];
  const rankedArgs: string[] = [];
  const terms = params
    .get("q")
    ?.slice(0, 200)
    .match(/[\p{L}\p{N}]+/gu);
  if (terms?.length) {
    where.push(
      "id IN (SELECT l.id FROM research_search JOIN research_listings l ON l.rowid=research_search.rowid WHERE research_search MATCH ?)",
    );
    const institutions = refs
      .filter((ref) =>
        [ref.name, ...ref.aliases].some((name) =>
          terms.every((term) => facetSlug(name).includes(facetSlug(term))),
        ),
      )
      .map((ref) => ref.id);
    args.push(terms.map((term) => '"' + term + '"*').join(" AND "));
    if (institutions.length) {
      where[0] =
        "(" +
        where[0] +
        " OR id IN (SELECT id FROM research_facets WHERE field='institution' AND value IN (SELECT value FROM json_each(?))))";
      args.push(JSON.stringify(institutions));
    }
  }
  const facetQueries: string[] = [];
  const scopes: Scope[] = [];
  let scope: Scope | undefined;
  let simple = !where.length;
  for (const key of [...fields, "label", ...datasetFields]) {
    const selected = params
      .getAll(key)
      .filter(Boolean)
      .slice(0, 15)
      .map(facetSlug)
      .map((value) => (key === "institution" ? (institutionFor(refs, value)?.id ?? value) : value));
    if (selected.length) {
      chosen[key] = selected;
      facetQueries.push(
        "SELECT id FROM research_facets WHERE field=? AND value IN (" +
          selected.map(() => "?").join(",") +
          ")",
      );
      args.push(key, ...selected);
      ranked.push(
        "EXISTS(SELECT 1 FROM research_facets f WHERE f.field=? AND f.value IN (" + selected.map(() => "?").join(",") + ") AND f.id=l.id)",
      );
      rankedArgs.push(key, ...selected);
      // Stored counts cover institution, topic and county scopes only.
      if ((fields as readonly string[]).includes(key) && selected.length === 1) scopes.push((scope = { field: key as Scope["field"], value: selected[0] }));
      else simple = false;
    }
  }
  const intersection = "id IN (" + facetQueries.join(" INTERSECT ") + ")";
  if (facetQueries.length) where.push(intersection);
  if (facetQueries.length > 1) simple = false;
  const kind = params.get("kind") ?? "";
  const kinds = kind === "__datasets" ? ["dataset", "regional-data"] : kind ? [kind] : [];
  // The facet filters alone, for a listing read from its kind.
  const faceted = [...ranked];
  const facetedArgs = [...rankedArgs];
  if (kind === "__datasets") {
    where.push("kind IN ('dataset','regional-data')");
    ranked.push("l.kind IN ('dataset','regional-data')");
    simple = false;
  } else if (kind) {
    where.push("kind=?");
    args.push(kind);
    ranked.push("l.kind=?");
    rankedArgs.push(kind);
  }
  const conditions = where.length;
  // These fields are part of a kind's public record but have no cross-kind facet.
  // Keep the same predicates for plain, text-ranked and kind-first queries. They
  // also invalidate stored counts, which cover only the ordinary facets above.
  function recordFilter(condition: (row: string) => string, ...values: string[]) {
    where.push(condition("record"));
    args.push(...values);
    ranked.push(condition("l.record"));
    rankedArgs.push(...values);
    faceted.push(condition("l.record"));
    facetedArgs.push(...values);
  }
  // Older FTS indexes contain unreviewed facility names. Until each listing is refreshed,
  // require every query term to be independently present in its public non-site fields.
  if (terms?.length && (!kind || kind === "study")) {
    recordFilter(row => {
      const table = row === "record" ? "" : "l.";
      // FTS uses word prefixes. A substring match would let "Lee" through for "sleep".
      // terms contain only letters and digits, so they cannot add GLOB wildcards.
      return `(${table}kind<>'study' OR json_extract(${row},'$.site_labels_version') IS 1 OR NOT EXISTS (
        SELECT 1 FROM json_each(?) term WHERE lower(' ' || ${table}title || ' ' || ${table}topic || ' ' ||
          coalesce(json_extract(${row},'$.id'),'') || ' ' || coalesce(json_extract(${row},'$.conditions'),'') || ' ' ||
          coalesce(json_extract(${row},'$.counties'),'') || ' ' || coalesce(json_extract(${row},'$.institutions'),''))
          NOT GLOB ('*[^a-z0-9]' || lower(term.value) || '*')))`;
    }, JSON.stringify(terms));
  }
  const recordFields = kind === "project" || kind === "publication" || kind === "study" || kind === "regional-data" ? recordFieldsByKind[kind] : [];
  for (const field of recordFields) {
    const value = params.get(field)?.trim();
    if (!value) continue;
    if (field === "owner") {
      // Match githubAccount() for older listings without an explicit login. Use the
      // whole first path segment so e.g. "penn" never includes "penn-lab".
      recordFilter((row) => {
        const login = `json_extract(${row},'$.owner.login')`;
        const code = `json_extract(${row},'$.code')`;
        const prefix = "https://github.com/";
        const path = `substr(${code},${prefix.length + 1})`;
        return `CASE WHEN ${login} GLOB '[A-Za-z0-9_]*' AND ${login} NOT GLOB '*[^A-Za-z0-9_.-]*' THEN ${login}
          WHEN ${code} LIKE '${prefix}%' THEN substr(${path},1,instr(${path}||'/','/')-1) END = ? COLLATE NOCASE`;
      }, value);
    } else recordFilter((row) => `json_extract(${row},'$.${field}')=? COLLATE NOCASE`, value);
  }
  if (kind === "project" && params.get("paper") === "1")
    recordFilter((row) => `(coalesce(json_extract(${row},'$.paper'),'')<>'' OR coalesce(json_array_length(${row},'$.papers'),0)>0)`);
  if (indexedRecruiting && kind === "study" && chosen.institution && chosen.county) {
    // A study counts for an institution in a county only when that institution has a site there.
    // A study with no stored pairs keeps the looser match on its separate institution and county facets.
    const pairs = (id: string) => `(${id} IN (SELECT study_id FROM research_study_places WHERE county IN (SELECT value FROM json_each(?))
      AND institution IN (SELECT value FROM json_each(?))) OR NOT EXISTS (SELECT 1 FROM research_study_places p WHERE p.study_id=${id}))`;
    const values = [JSON.stringify(chosen.county), JSON.stringify(chosen.institution)];
    where.push(pairs("id")), args.push(...values);
    ranked.push(pairs("l.id")), rankedArgs.push(...values);
    faceted.push(pairs("l.id")), facetedArgs.push(...values);
  }
  const site = kind === "study" && params.get("site")?.trim().slice(0, 120);
  const recruiting = kind === "study" && params.get("local_recruiting") === "1";
  const recruitingIndex = indexedRecruiting && recruiting && !site && !terms?.length && !facetQueries.length
    && !params.getAll("county").some(Boolean);
  if ((site || recruiting) && !recruitingIndex) {
    // County, free text and status must all describe the same registry site.
    const counties = params.getAll("county").filter(Boolean).slice(0, 15).map(facetSlug);
    const conditions: string[] = [];
    if (recruiting) conditions.push("json_extract(s.value,'$.status')='RECRUITING'");
    if (counties.length) conditions.push("lower(json_extract(s.value,'$.county')) IN (SELECT value FROM json_each(?))");
    recordFilter((row) => {
      const filter = site ? [`instr(lower(${publicSiteSql(row)} || ' ' ||
        coalesce(json_extract(s.value,'$.city'),'') || ' ' || coalesce(json_extract(s.value,'$.zip'),'')),lower(?))>0`, ...conditions] : conditions;
      return `EXISTS (SELECT 1 FROM json_each(${row},'$.sites') s WHERE ${filter.join(" AND ")})`;
    },
      ...(site ? [site] : []), ...(counties.length ? [JSON.stringify(counties)] : []));
  }
  // Optional date bounds: added_from/added_to on the listing date, date_from/date_to on the
  // published or last-push date. A bound is YYYY, YYYY-MM or YYYY-MM-DD and is inclusive.
  for (const [key, column] of [["added", "added"], ["date", "activity"]]) {
    const [after, before] = ["_from", "_to"].map((end) => dateBound(params.get(key + end)));
    if (after) {
      where.push(column + ">=?"), args.push(after);
      for (const [to, toArgs] of [[ranked, rankedArgs], [faceted, facetedArgs]]) to.push("l." + column + ">=?"), toArgs.push(after);
    }
    if (before) {
      where.push(column + "<>'' AND " + column + "<=?"), args.push(before + "~");
      for (const [to, toArgs] of [[ranked, rankedArgs], [faceted, facetedArgs]])
        to.push("l." + column + "<>'' AND l." + column + "<=?"), toArgs.push(before + "~");
    }
  }
  const from = (recruitingIndex ? recruitingFrom : " FROM research_visible") + (where.length ? " WHERE " + where.join(" AND ") : "");
  // Only one facet value and/or a kind: stored counts answer the totals, and a large scope can
  // be read in listing order instead of being collected and sorted.
  const stored = !recruitingIndex && simple && where.length === conditions ? { scope, kind } : undefined;
  const relevance =
    // Institution names need no separate match here: each listing's institution IDs are in its
    // indexed keywords, so a search for "health" already finds listings at Jefferson Health.
    terms?.length
      ? {
          // Rank in the full-text index and check filters on each candidate in rank order, so the
          // cost follows the page shown rather than the number of matches.
          sql:
            "SELECT v.kind,v.record,v.id FROM research_search s JOIN research_listings l ON l.rowid=s.rowid JOIN research_visible v ON v.id=l.id WHERE research_search MATCH ?" +
            ranked.map((c) => " AND " + c).join("") +
            " ORDER BY s.rank,l.id LIMIT 24 OFFSET ?",
          // Counts stop after cap + 1 matches, so a broad search costs the same as a
          // narrower one. Past the cap the page says "more than" instead of exact counts.
          count:
            "WITH m AS MATERIALIZED (SELECT v.kind,v.group_id FROM research_search s JOIN research_listings l ON l.rowid=s.rowid JOIN research_visible v ON v.id=l.id WHERE research_search MATCH ?" +
            ranked.map((c) => " AND " + c).join("") +
            ` LIMIT ${cap + 1}) SELECT kind,count(*) n,count(DISTINCT group_id) works FROM m GROUP BY kind`,
          // The same matches as rows, for the counts beside the filters.
          matches:
            " FROM research_search s JOIN research_listings l ON l.rowid=s.rowid JOIN research_visible v ON v.id=l.id WHERE research_search MATCH ?" +
            ranked.map((c) => " AND " + c).join(""),
          args: [args[0], ...rankedArgs],
        }
      : undefined;
  // The same filters read from the kind's listings, checking each one's facets. This is far
  // cheaper when the kind is small and the facet large: datasets in Philadelphia County, say.
  // The named index and the join order keep SQLite from choosing another starting point, which
  // it otherwise does for some orders and for two kinds.
  const byKind =
    kinds.length && facetQueries.length && !terms?.length
      ? {
          from:
            ` FROM (SELECT id kid FROM research_listings INDEXED BY research_kind WHERE kind IN (${kinds.map(() => "?").join(",")})) k` +
            " CROSS JOIN research_visible l ON l.id=k.kid WHERE " +
            faceted.join(" AND "),
          args: [...kinds, ...facetedArgs],
          kinds,
        }
      : undefined;
  const paired = !terms?.length && facetQueries.length === 2 && scopes.length === 2;
  // Pair pages cover only the resolved facets and an optional single kind.
  // Date ranges and record predicates change the result even when paired is true.
  const pair = paired && where.length === conditions && kind !== "__datasets"
    ? [...scopes].sort((a, b) => a.field < b.field ? -1 : 1).flatMap(s => [s.field, s.value]).concat(kind)
    : undefined;
  // A single facet without stored totals can still use the listing index.
  // The facet predicate uses the same normalized values as the collecting query.
  const orderedFacet = !terms?.length && facetQueries.length === 1 && !stored && where.length === conditions && kind !== "__datasets"
    ? { filter: faceted[0]!.replace("l.id", "o.id"), args: facetedArgs, kind }
    : undefined;
  return { from, args, facetCount: facetQueries.length, intersection, scopes, paired, stored, relevance, byKind, pair, orderedFacet };
}

// Keep the candidate set first and evaluate current visibility on every read.
const recruitingFrom = " FROM research_study_recruiting CROSS JOIN research_visible USING(id)";
const recruitingOrder = (from: string, order: string) =>
  from.startsWith(recruitingFrom) && order === "activity DESC,id" ? "recruiting_activity DESC,id" : order;

async function withRecruitingIndex<T>(params: URLSearchParams, read: (indexed: boolean) => Promise<T>): Promise<T> {
  const pairs = params.getAll("institution").some(Boolean) && params.getAll("county").some(Boolean);
  if (params.get("kind") === "study" && (params.get("local_recruiting") === "1" || pairs)) {
    try {
      return await read(true);
    } catch (error) {
      // The previous database schema remains readable during rollout and rollback.
      if (!(error instanceof Error) || !/no such table: (?:main\.)?research_study_(?:recruiting|places)\b/i.test(error.message)) throw error;
    }
  }
  return read(false);
}

/** The sampled institution list must use the same scope as the ranked result set. */
export const rankedMatches = (params: URLSearchParams, refs: Institution[]) => searchSource(params, refs).relevance;

/**
 * Chooses between collecting a filtered listing by facet and by kind, from the stored totals.
 * Reading by kind wins when the selected kinds hold fewer listings than the facet value does;
 * for a facet with no stored total, when they are at most a twentieth of the directory. Both
 * forms return the same rows, so without stored totals the facet form stays.
 */
async function filterSource(db: ResearchDb, source: ReturnType<typeof searchSource>, checkSnapshot = false) {
  const { from, args, byKind, paired, scopes } = source;
  const probe = !source.relevance && (paired || (source.facetCount > 2 && scopes.length === source.facetCount));
  if (!byKind && !probe && !checkSnapshot) return { from, args };
  try {
    // Fetch the current generation alongside the planner's size estimates. Only a
    // complete, still-visible snapshot permits reusing exact counts across pages.
    const stamp = checkSnapshot ? ",(SELECT generation FROM research_current_snapshot) generation" : "";
    // Label totals do not supply cursor positions or stored pages. Only the
    // unmodified query for a single label and kind can use them as exact counts.
    const facet = source.orderedFacet;
    const label = checkSnapshot && facet?.kind && facet.args.length === 2 && facet.args[0] === "label"
      ? facet.args[1] : undefined;
    const requested = label ? [{ field: "label", value: label }] : scopes;
    const sizes = await rows<KindCount & { scope_field: string; scope_value: string; generation?: string | null }>(
      db,
      `SELECT scope_field,scope_value,kind,n,works${stamp} FROM research_summary_kinds WHERE (scope_field='' AND scope_value='')` +
        requested.map(() => " OR (scope_field=? AND scope_value=?)").join(""),
      ...requested.flatMap((s) => [s.field, s.value]),
    );
    const size = (field: string, value: string, only?: string[]) =>
      sizes
        .filter((row) => row.scope_field === field && row.scope_value === value && (!only || only.includes(row.kind)))
        .reduce((sum, row) => sum + row.n, 0);
    const everything = size("", "");
    const generation = sizes[0]?.generation;
    const labels = generation && label && facet ? sizes
      .filter(row => row.scope_field === "label" && row.scope_value === label && row.kind === facet.kind)
      .map(({ kind, n, works }) => ({ kind, n, works })) : [];
    // Old writers published no label rows. An absent row is not proof of zero matches.
    const exactCounts = labels.length ? labels : undefined;
    const ofKind = size("", "", byKind?.kinds);
    const smaller = scopes.length
      ? ofKind < Math.min(...scopes.map((s) => size(s.field, s.value)))
      : ofKind * 20 <= everything;
    if (byKind && everything && smaller) return { from: byKind.from, args: byKind.args, everything, generation, exactCounts };
    // Probe larger single-valued facets by their full (field,value,id) key.
    // Without a selective first facet, keep the multi-way INTERSECT.
    if (probe) {
      const ranked = scopes.map(scope => ({ scope, n: size(scope.field, scope.value) })).reverse().sort((a, b) => a.n - b.n);
      const [first, ...rest] = ranked;
      if (first?.n && (paired || first.n * 4 <= rest[rest.length - 1]!.n)) {
        const probes = rest.map(() => ` AND EXISTS (SELECT 1 FROM research_facets other
          WHERE other.field=? AND other.value=? AND other.id=f.id)`).join("");
        return {
          from: from.replace(source.intersection, `id IN (SELECT f.id FROM research_facets f
            WHERE f.field=? AND f.value=?${probes})`),
          args: [...ranked.flatMap(({ scope }) => [scope.field, scope.value]), ...args.slice(scopes.length * 2)],
          everything,
        };
      }
    }
    return { from, args, everything, generation, exactCounts };
  } catch {
    return { from, args };
  }
}

type Scope = { field: (typeof fields)[number]; value: string };
type KindCount = { kind: ListingKind; n: number; works: number };

/**
 * Migration 0059 invalidates the stamp immediately on a withdrawal or visibility change.
 * Test it in the same statement as the numbers. Only databases predating the view may
 * use the old visibility checks. An empty view means the stored data must not be used.
 */
export async function readStoredSummary<T>(
  db: ResearchDb,
  read: (guard: string, withoutDatasets: boolean) => Promise<T>,
): Promise<T | undefined> {
  try {
    return await read(" AND EXISTS (SELECT 1 FROM research_current_snapshot)", false);
  } catch (error) {
    if (!/no such table:\s*(?:main\.)?research_current_snapshot\b/i.test(String(error))) return undefined;
  }
  try {
    const [state] = await rows<{
      visible: number; refreshed: number; regional_visible: number; regional_refreshed: number;
      studies_match: number; removals: string | null;
    }>(db, `
      SELECT EXISTS(SELECT 1 FROM research_visible WHERE kind='dataset') visible,
        coalesce((SELECT CAST(first AS INTEGER) FROM research_summary_kinds WHERE scope_field='visibility' AND kind='dataset'),0) refreshed,
        EXISTS(SELECT 1 FROM research_visible WHERE kind='regional-data') regional_visible,
        coalesce((SELECT CAST(first AS INTEGER) FROM research_summary_kinds WHERE scope_field='visibility' AND kind='regional-data'),0) regional_refreshed,
        EXISTS(SELECT 1 FROM research_visible WHERE kind='study') =
        EXISTS(SELECT 1 FROM research_summary_kinds WHERE scope_field='' AND scope_value='' AND kind='study') studies_match,
        (SELECT group_concat(name) FROM sqlite_master WHERE type='table' AND name GLOB '*_removals') removals`);
    if (!state.studies_match) return undefined;
    if (state.visible && !state.refreshed) return undefined;
    if (state.regional_visible !== state.regional_refreshed) return undefined;
    // Before 0059 the summary cannot tell which withdrawals it already reflects.
    // Check each installed ledger in the count query, including partial removals.
    const optional = ["study_removals", "dataset_removals", "regional_data_removals"];
    const installed = state.removals?.split(",") ?? [];
    const ledgers = ["publication_removals", "public_directory_removals", ...optional.filter((name) => installed.includes(name))];
    const guard = " AND EXISTS(SELECT 1 FROM research_summary_kinds WHERE scope_field='' AND scope_value='')" +
      ledgers.map((table) => ` AND NOT EXISTS(SELECT 1 FROM ${table})`).join("");
    return await read(guard, !state.visible && !!state.refreshed);
  } catch {
    return undefined;
  }
}

/**
 * Totals written by ops/research-summary.sql for the whole directory or one facet value.
 * Returns nothing while those tables are missing, mid-refresh or have no row for the scope,
 * and the caller then counts directly.
 */
async function storedCounts(db: ResearchDb, scope: Scope | undefined, kind: string) {
  return readStoredSummary(db, async (guard, withoutDatasets) => {
    const exclude = withoutDatasets ? " AND kind<>'dataset'" : "";
    // Databases without the snapshot view have no generation, so nothing is kept for them.
    const generation = guard.includes("research_current_snapshot") ? "(SELECT generation FROM research_current_snapshot)" : "NULL";
    const found = await rows<KindCount & { everything: number | null; of_kind: number | null; generation: string | null }>(
      db,
      `SELECT kind,n,works,
         (SELECT sum(n) FROM research_summary_kinds WHERE scope_field='' AND scope_value=''${exclude}) everything,
         (SELECT n FROM research_summary_kinds WHERE scope_field='' AND scope_value='' AND kind=?${exclude}) of_kind,
         ${generation} generation
       FROM research_summary_kinds WHERE scope_field=? AND scope_value=?${exclude}${guard} ORDER BY kind`,
      kind,
      scope?.field ?? "",
      scope?.value ?? "",
    );
    const everything = found[0]?.everything;
    if (!everything) return undefined;
    const ofKind = found[0].of_kind ?? 0;
    return {
      everything,
      generation: found[0].generation,
      // A kind that is most of the directory is spread through every listing order.
      commonKind: !!kind && ofKind * 2 > everything,
      kindFirst: !!scope && !!kind && ofKind < found.reduce((sum, row) => sum + row.n, 0),
      counts: found.filter((row) => !kind || row.kind === kind).map(({ kind, n, works }) => ({ kind, n, works })),
    };
  });
}

/**
 * Lists one facet value, or one common kind, in listing order. Reading in order stops after the
 * rows shown, so it wins when the matches are a large share of the directory; a small scope is
 * cheaper to collect and sort. The unary plus keeps SQLite from collecting by kind or by id first.
 */
function orderedScan(
  stored: { scope?: Scope; kind: string },
  known: { everything: number; commonKind: boolean },
  total: number,
  order: string,
  wanted: number,
  extra?: { sql: string; args: string[] },
  matching = total,
) {
  const { scope, kind } = stored;
  // A kind alone follows the same share rule as a facet value: clinical studies are a fifth of
  // the directory and fill a page early in date order, while datasets would be read past
  // thousands of publications. Production measured 88 rows read against 38,703 for studies.
  // Walking the index reads about wanted × everything / matching rows; collecting reads the whole
  // scope. They differ when only some of the scope can match, as for updates.
  if ((!scope && !kind) || total * matching <= wanted * known.everything) return undefined;
  const where = [
    ...(scope ? ["EXISTS(SELECT 1 FROM research_facets f WHERE f.field=? AND f.value=? AND f.id=+v.id)"] : []),
    ...(kind ? [(known.commonKind || !scope ? "+" : "") + "kind=?"] : []),
    ...(extra ? [extra.sql] : []),
  ];
  return {
    sql: " FROM research_visible v WHERE " + where.join(" AND ") + " ORDER BY " + order,
    args: [...(scope ? [scope.field, scope.value] : []), ...(kind ? [kind] : []), ...(extra?.args ?? [])],
  };
}

/**
 * Sorts ids alone and reads records for the page shown. Sorting whole records made SQLite hold
 * every earlier one in memory: 184 MB for a late page of a 40,000-paper institution in a local copy.
 */
const pageByIds = (columns: string, ids: string, order: string) =>
  `SELECT ${columns} FROM (${ids}) CROSS JOIN research_listings USING(id) ORDER BY ${order}`;

const sortedPage = (columns: string, from: string, order: string, limit: string, cursor = "") =>
  / WHERE /.test(from)
    ? pageByIds(columns, `SELECT id${from}${cursor && " AND " + cursor} ORDER BY ${recruitingOrder(from, order)} LIMIT ${limit} OFFSET ?`, order)
    : // Unfiltered lists already follow an index and sort nothing.
      `SELECT ${columns}${from}${cursor && " WHERE " + cursor} ORDER BY ${order} LIMIT ${limit} OFFSET ?`;

/** Ids kept together for a filtered list, in order: 100 pages of 24. */
const idBlock = 2400;
const keptSeconds = 86_400;

/** The order index supplies candidate ids. Probe facets before looking up current visibility. */
function orderedIds(column: string, order: string, filter: string | undefined, kind: string) {
  const where = [
    ...(filter ? [filter] : []),
    "v.id=o.id",
    // CROSS JOIN fixes the order. The ID lookup can also constrain kind on
    // research_filter_order before doing removal and visibility checks.
    ...(kind ? ["v.kind=?"] : []),
  ];
  return `SELECT o.id FROM (SELECT id,${column} FROM research_listings) o CROSS JOIN research_visible v WHERE ${where.join(" AND ")} ORDER BY ${order}`;
}

function shortTail(
  stored: { scope?: Scope; kind: string },
  known: { everything: number; generation: string | null },
  total: number,
  offset: number,
  column: string,
  limit: number,
) {
  const after = Math.max(0, total - offset - limit);
  // A few dense pages at the older end can read far fewer IDs than a kept block.
  // Do not do this for sparse scopes or when filling a block amortizes a long walk.
  if (!known.generation || total < 6000 || total * 8 < known.everything || after >= offset || after >= 120) return;
  const { scope, kind } = stored;
  const facet = scope ? "EXISTS(SELECT 1 FROM research_facets f WHERE f.field=? AND f.value=? AND f.id=o.id) AND " : "";
  const guard = "(SELECT generation FROM research_current_snapshot)=?";
  const sql = orderedIds(column, `o.${column} ASC,o.id DESC`, facet + guard, kind) + " LIMIT ? OFFSET ?";
  return {
    sql,
    args: [...(scope ? [scope.field, scope.value] : []), known.generation, ...(kind ? [kind] : []), Math.min(limit, total - offset), after],
  };
}

/**
 * Ids of one run of a long list, read from the nearer end: the last page is linked from every page,
 * and from the front it costs the whole list. A large share of the directory is stepped through in
 * listing order from indexes, with research_filter_order giving each kind: reading every listing's row
 * for it took ten times the pages. (The `original` order still reads rows.) A smaller list is cheaper to
 * collect and sort; over 580 timed reads the factor 3 cost 7% more than always choosing right.
 */
async function idRun(db: ResearchDb, source: ReturnType<typeof searchSource>, known: NonNullable<Awaited<ReturnType<typeof storedCounts>>>, total: number, column: string, start: number) {
  const size = Math.min(idBlock, total - start), after = total - start - size;
  const fromEnd = after < start, skip = fromEnd ? after : start;
  const named = column === "title", text = named ? " COLLATE NOCASE" : "";
  const by = (row: string) => `${row}${column}${text} ${named === fromEnd ? "DESC" : "ASC"},${row}id ${fromEnd ? "DESC" : "ASC"}`;
  // A saved run covers the same sort, scope and membership as the live counts.
  // Do not use a partial run or cross generations, even on a cold cache fill.
  const { scope, kind } = source.stored!;
  if (known.generation && (column === "activity" || column === "added") && total >= 5000) {
    const idsColumn = column === "added" ? "added_ids" : "ids";
    try {
      const [row] = await rows<{ ids: string }>(db,
        `SELECT ${idsColumn} ids FROM research_list_pages
         WHERE field=? AND value=? AND kind=? AND block=? AND generation=?
         AND generation=(SELECT generation FROM research_current_snapshot)`,
        scope?.field ?? "", scope?.value ?? "", kind, start / idBlock, known.generation);
      if (row) {
        const saved: unknown = JSON.parse(row.ids);
        if (Array.isArray(saved) && saved.length === size && saved.every(id => typeof id === "string" && id)
            && new Set(saved).size === size) return saved as string[];
      }
    } catch (error) {
      if (!(error instanceof SyntaxError) && !/no such table:.*research_list_pages/i.test(String(error))) throw error;
    }
  }
  let list: { sql: string; args: string[] };
  if (total * total * 3 > (skip + size) * known.everything) {
    list = {
      sql: orderedIds(column, by("o."), scope && "EXISTS(SELECT 1 FROM research_facets f WHERE f.field=? AND f.value=? AND f.id=o.id)", kind),
      args: [...(scope ? [scope.field, scope.value] : []), ...(kind ? [kind] : [])],
    };
  } else {
    const { from, args } = (known.kindFirst ? source.byKind : undefined) ?? source;
    list = { sql: `SELECT id${from} ORDER BY ${by("")}`, args };
  }
  const ids = (await rows<{ id: string }>(db, list.sql + " LIMIT ? OFFSET ?", ...list.args, size, skip)).map(({ id }) => id);
  return fromEnd ? ids.reverse() : ids;
}

/** The generation of the stored counts. Any import, removal or visibility change clears it until the next refresh. */
const currentGeneration = async (db: ResearchDb) =>
  (await rows<{ generation: string }>(db, "SELECT generation FROM research_current_snapshot"))[0]?.generation;

/** Only complete, current summary counts may replace the live sitemap counts. */
export async function sitemapCounts(db: ResearchDb, kinds: string[]) {
  const counts = new Map<string, number>();
  if (kinds.length) {
    try {
      const stored = await rows<{ kind: string; n: number }>(db,
        "SELECT kind,n FROM research_summary_kinds WHERE scope_field='' AND scope_value='' AND EXISTS(SELECT 1 FROM research_current_snapshot)");
      for (const row of stored) if (Number.isSafeInteger(row.n) && row.n > 0) counts.set(row.kind, row.n);
    } catch (error) {
      if (!/no such table:.*research_(summary_kinds|current_snapshot)/i.test(String(error))) throw error;
    }
  }
  for (const kind of kinds) {
    if (counts.has(kind)) continue;
    const [row] = await rows<{ n: number }>(db, "SELECT count(*) n FROM research_visible WHERE kind=?", kind);
    counts.set(kind, row.n);
  }
  return counts;
}

type SitemapRow = { id: string; checked: string | null };

/** Seek to a saved boundary in the visible index. Keep the live offset for older or changing directories. */
export function sitemapPart(db: ResearchDb, kind: "publication" | "study" | "dataset", size: number, part: number) {
  return cachedProjection(db.projections, "directory-sitemap", [kind, size, part], () => currentGeneration(db), async () => {
    const select = "SELECT id,json_extract(record,'$.checked') checked FROM research_visible WHERE kind=?";
    if (size === 5000 && part > 1) {
      try {
        const page = await rows<SitemapRow>(db,
          select + ` AND id>=(SELECT first_id FROM research_sitemap_starts WHERE kind=? AND part=?
            AND generation=(SELECT generation FROM research_current_snapshot)) ORDER BY id LIMIT ?`,
          kind, kind, part, size);
        if (page.length) return page;
      } catch (error) {
        if (!/no such table:.*research_(sitemap_starts|current_snapshot)/i.test(String(error))) throw error;
      }
    }
    return rows<SitemapRow>(db, select + " ORDER BY id LIMIT ? OFFSET ?", kind, size, (part - 1) * size);
  }, keptSeconds);
}

type PageRow = { kind: ListingKind; record: string; id: string; activity: string; added: string };

/** Read a page's visible records and validate its snapshot in the same statement. */
async function storedPairPage(db: ResearchDb, pair: string[], offset: number, added: boolean, feed = false) {
  const block = Math.floor(offset / idBlock);
  const length = feed ? 25 : 24;
  const ids = added ? "added_ids" : "ids";
  const crosses = feed && offset % idBlock + length > idBlock;
  // Only the feed's lookahead can cross a block boundary. It needs one extra ID.
  const next = crosses ? `LEFT JOIN research_pair_pages n ON n.pair=p.pair AND n.kind=p.kind AND n.block=p.block+1
    AND n.generation=p.generation AND json_array_length(n.${ids})=min(${idBlock},p.total-(p.block+1)*${idBlock})` : "";
  const id = `json_extract(p.ids,'$[' || (p.start+i-p.block*${idBlock}) || ']')`;
  const listing = crosses ? `CASE WHEN p.start+i >= (p.block+1)*${idBlock} THEN json_extract(n.${ids},'$[0]') ELSE ${id} END` : id;
  try {
    const found = await rows<Pick<PageRow, "kind" | "id"> & { record: string | null; counts: string; total: number; start: number }>(db, `
      WITH RECURSIVE saved AS MATERIALIZED (
        SELECT pair,kind,block,generation,counts,${ids} ids FROM research_pair_pages
        WHERE pair=json_array(?,?,?,?) AND kind=? AND block<=?
          AND generation=(SELECT generation FROM research_current_snapshot)
        ORDER BY block DESC LIMIT 1
      ), summary AS MATERIALIZED (
        SELECT *,CAST(? AS INTEGER) wanted,(SELECT sum(json_extract(value,'$.n')) FROM json_each(counts)) total FROM saved
      ), page AS MATERIALIZED (
        SELECT *,${feed ? "wanted" : "min(wanted,((total-1)/24)*24)"} start FROM summary
        WHERE block=min(wanted/${idBlock},(total-1)/${idBlock})
          AND json_array_length(ids)=min(${idBlock},total-block*${idBlock})
      ), slots(i) AS (
        VALUES(0) UNION ALL SELECT i+1 FROM slots WHERE i+1<${length}
      )
      SELECT p.counts,p.total,p.start,v.kind,v.record,v.id FROM page p
      ${next} LEFT JOIN slots ON p.start+i<p.total
      LEFT JOIN research_visible v ON v.id=${listing}
      ORDER BY i`, ...pair, block, offset);
    const row = found[0];
    if (!row) return;
    const items = found.flatMap(item => item.record === null ? [] : [readListing({ kind: item.kind, record: item.record, id: item.id })]);
    // An outdated or incomplete block must fall back to the live intersection.
    if (items.length !== Math.max(0, Math.min(length, row.total - row.start))) return;
    return { counts: JSON.parse(row.counts) as KindCount[], total: row.total, page: row.start / 24 + 1, items };
  } catch (error) {
    // Older installations still use the live intersection until their first refresh.
    if (!/no such table:\s*(?:main\.)?research_(?:pair_pages|current_snapshot)\b/i.test(String(error))) throw error;
  }
}

/** The listings with these ids, in this order. Read through research_visible, so kept ids never show a withdrawn record. */
async function listingsById(db: ResearchDb, ids: string[]) {
  const found = await rows<PageRow>(db,
    "SELECT kind,record,id,activity,added FROM research_visible WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(ids));
  const byId = new Map(found.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

function readListing(row: Pick<PageRow, "kind" | "record" | "id">): Listing {
  if (row.kind === "regional-data") return { kind: row.kind, record: regionalListing(row.id, row.record) };
  const record = JSON.parse(row.record);
  return { kind: row.kind, record: row.kind === "study" ? publicStudy(record) : record };
}
export function researchFeed(db: ResearchDb, params: URLSearchParams, refs: Institution[]) {
  return withRecruitingIndex(params, (indexed) => researchFeedFrom(db, params, refs, indexed));
}

async function researchFeedFrom(db: ResearchDb, params: URLSearchParams, refs: Institution[], indexed: boolean) {
  const source = searchSource(params, refs, searchCountCap, indexed);
  const { stored } = source;
  const page = pageNumber(params);
  const offset = (page - 1) * 24;
  if (source.pair) {
    const saved = await storedPairPage(db, source.pair, offset, true, true);
    if (saved) return { page, items: saved.items.slice(0, 24), hasMore: saved.items.length > 24 };
  }
  const known = stored && (stored.scope || stored.kind) ? await storedCounts(db, stored.scope, stored.kind) : undefined;
  const total = known?.counts.reduce((sum, row) => sum + row.n, 0) ?? 0;
  // Read the last 25 in Added order when the current totals make a short reverse
  // walk possible. Keep the feed's original page number, including empty pages.
  const tail = known && offset < total && shortTail(stored!, known, total, offset, "added", 25);
  if (tail) {
    const result = await rows<PageRow>(db, pageByIds("kind,record,id", tail.sql, "added DESC,id"), ...tail.args);
    if (result.length === Math.min(25, total - offset))
      return { page, items: result.slice(0, 24).map(readListing), hasMore: result.length > 24 };
  }
  const scan =
    known && orderedScan(stored!, known, total, "added DESC,id", page * 24 + 1);
  const { from, args } = known ? ((known.kindFirst && source.byKind) || source) : await filterSource(db, source);
  const result = await rows<Pick<PageRow, "kind" | "record" | "id">>(
    db,
    scan ? "SELECT kind,record,id" + scan.sql + " LIMIT 25 OFFSET ?" : sortedPage("kind,record,id", from, "added DESC,id", "25"),
    ...(scan ? scan.args : args),
    offset,
  );
  return { page, items: result.slice(0, 24).map(readListing), hasMore: result.length > 24 };
}

/** What's new reads at most this many pages; deeper offsets would read most of the index. */
export const activityPages = 40;
/** The kinds whose sources record a first date as well as the latest, so an update can be told apart. */
const updatedKinds: ListingKind[] = ["project", "study", "regional-data"];

/**
 * What's new: listings with a full activity date (publication, code push, registry update or
 * release) on or before `today`, newest first, read from the activity index so the cost follows
 * the page shown. Nothing is counted; one extra row tells whether another page follows.
 */
export function researchByActivity(db: ResearchDb, params: URLSearchParams, refs: Institution[], today: string) {
  return withRecruitingIndex(params, (indexed) => researchByActivityFrom(db, params, refs, today, indexed));
}

async function researchByActivityFrom(db: ResearchDb, params: URLSearchParams, refs: Institution[], today: string, indexed: boolean) {
  const mode = activityMode(params);
  const page = Math.min(pageNumber(params), activityPages);
  const kind = params.get("kind");
  // These sources have only one date, so they cannot meet the two-date update rule below.
  if (mode === "updated" && (kind === "publication" || kind === "dataset"))
    return { page, items: [], days: [], next: false };

  const filters = new URLSearchParams(params);
  filters.delete("sort");
  // Readers see source dates only. The date a record was added stays in the feed and the API.
  const column = "activity";
  const source = searchSource(filters, refs, searchCountCap, indexed);
  const { stored } = source;
  const order = column + " DESC,id";
  // A check by the Desk is not an update at the source. Restrict updates to sources
  // that record both dates, and require two different days, in chronological order.
  const first = `CASE kind WHEN 'project' THEN json_extract(record,'$.created')
    WHEN 'study' THEN json_extract(record,'$.first_posted')
    WHEN 'regional-data' THEN json_extract(record,'$.publisher_created') END`;
  const dated = `${column}<=? AND length(${column})=10` + (mode === "updated"
    ? ` AND kind IN (${updatedKinds.map((k) => `'${k}'`).join(",")}) AND length(${first})=10 AND activity>(${first})` : "");
  // A large facet value or a common kind is read in activity order; a small one is collected and sorted.
  const known = stored && (stored.scope || stored.kind) ? await storedCounts(db, stored.scope, stored.kind) : undefined;
  const sum = (counts: KindCount[]) => counts.reduce((total, row) => total + row.n, 0);
  // Only the kinds above can be updates. A publication-heavy institution has few, and walking
  // the whole index for them read 98,000 rows in production.
  const matching = known && mode === "updated" ? sum(known.counts.filter((row) => updatedKinds.includes(row.kind) && (!kind || row.kind === kind))) : undefined;
  const scan = known && orderedScan(stored!, known, sum(known.counts), order, page * 24 + 1, undefined, matching);
  // For two broad filters, start with a smaller collection when its size warrants it.
  // Otherwise retain INTERSECT. Probing one facet per match slowed activity queries.
  const compareKind = source.paired && source.byKind && (kind === "project" || kind === "dataset" || kind === "regional-data");
  const { from, args } = compareKind ? await filterSource(db, { ...source, paired: false }) : source;
  const columns = `SELECT kind,record,id,${column} AS day`;
  const sql = scan
    ? columns + scan.sql.replace(" ORDER BY ", ` AND ${dated} ORDER BY `)
    : columns + from + (from.includes(" WHERE ") ? " AND " : " WHERE ") + dated + " ORDER BY " + recruitingOrder(from, order);
  const result = await rows<{ kind: Listing["kind"]; record: string; id: string; day: string }>(
    db,
    sql + " LIMIT 25 OFFSET ?",
    ...(scan ? scan.args : args),
    today,
    (page - 1) * 24,
  );
  const shown = result.slice(0, 24);
  return { page, items: shown.map(readListing), days: shown.map((row) => row.day), next: result.length > 24 && page < activityPages };
}
/**
 * The column a listing order reads. Pages order by source dates: `activity` is the latest
 * (publication, push, registry update or release) and `original` the first (publication,
 * GitHub creation, first registry posting or release). Without a choice, the latest date
 * leads. `added`, the directory's own date, stays available to the feed and the API.
 */
export function sortColumnFor(sort: string | null) {
  return sort === "name" ? "title" : sort === "original" ? "original" : sort === "added" ? "added" : "activity";
}
/** The date orders a kind offers, latest date first. Publications and datasets have one date. */
export function dateOrders(kind: string | null): [string, string][] {
  switch (kind) {
    case "publication":
      return [["activity", "Publication date"]];
    case "project":
      return [["activity", "Last pushed to GitHub"], ["original", "Created on GitHub"]];
    case "study":
      return [["activity", "Registry updated"], ["original", "First posted"]];
    case "dataset":
      return [["activity", "Release date"]];
    case "__datasets":
      return [["activity", "Release or update date"]];
    case "regional-data":
      return [["activity", "Last updated by publisher"], ["original", "First published by publisher"]];
    default:
      return [["activity", "Published or updated"], ["original", "First published or created"]];
  }
}
/** Words for a page title or heading: how the listings are ordered. */
export function orderWords(kind: string | null, sort: string | null) {
  if (sort === "name") return "by title";
  if (sort && sort !== "activity" && sort !== "original") return "";
  const original = sort === "original" && dateOrders(kind).some(([v]) => v === "original");
  const words: Record<string, [string, string]> = {
    publication: ["by publication date", "by publication date"],
    project: ["by last push", "by GitHub creation date"],
    study: ["by registry update", "by first posting"],
    dataset: ["by release date", "by release date"],
    "regional-data": ["by publisher update", "by first publication"],
    __datasets: ["by release or update date", "by release or update date"],
  };
  const [latest, first] = words[kind ?? ""] ?? ["by latest publication or update", "by first publication or creation"];
  return original ? first : sort ? latest : "";
}
/** The scope stored counts can answer: nothing, one kind, one facet value, or one of each. */
export function storedScope(params: URLSearchParams, refs: Institution[]) {
  return searchSource(params, refs).stored;
}

/** How many of the listings shown carry each filter value, by filter. */
export type FilterCounts = Partial<Record<(typeof fields)[number], Map<string, number>>>;
export type MatchInsight = {
  counts: FilterCounts;
  /** Publications among the matches by year of publication, how many are open access, and how many there are. */
  years: Map<string, number>;
  open: number;
  publications: number;
};

/**
 * The most matches a view counts for its filter choices. Production reads about 20 rows a match
 * (6,392 for 311 matches, 16,114 for 698, measured 2026-12-03), so this keeps one view near 12,000.
 */
export const insightCap = 600;

type InsightRow = {
  field: "institution" | "county" | "topic" | "year" | "open" | "publications" | "matched";
  value: string;
  n: number;
};
const insightSql = `SELECT f.field,f.value,count(DISTINCT m.group_id) n FROM m JOIN research_facets f ON f.id=+m.id
     WHERE +f.field IN ('institution','topic','county') GROUP BY f.field,f.value
     UNION ALL SELECT 'year',year,count(DISTINCT group_id) FROM m WHERE kind='publication' AND year<>'' GROUP BY year
     UNION ALL SELECT 'open','',count(DISTINCT group_id) FROM m WHERE open
     UNION ALL SELECT 'publications','',count(DISTINCT group_id) FROM m WHERE kind='publication'
     UNION ALL SELECT 'matched','',count(*) FROM m`;

function readInsight(found: InsightRow[]): MatchInsight {
  const one = (field: string) => found.find((row) => row.field === field)?.n ?? 0;
  const map = (field: string) => new Map(found.filter((row) => row.field === field).map((row) => [row.value, row.n]));
  return {
    counts: { institution: map("institution"), topic: map("topic"), county: map("county") },
    years: map("year"),
    open: one("open"),
    publications: one("publications"),
  };
}

/**
 * Counts across every listing a filtered view matches: how many carry each institution, topic and
 * county, and for the publications among them, the years and the open-access share. A preprint and
 * its journal version count once. It reads each match, so the caller asks only when the matches
 * are at most `insightCap`; past it this returns nothing.
 */
export async function matchInsight(db: ResearchDb, params: URLSearchParams, refs: Institution[], cap = insightCap): Promise<MatchInsight | undefined> {
  const source = searchSource(params, refs, cap);
  if (source.pair && cap === insightCap) {
    try {
      const [saved] = await rows<{ insights: string }>(db, `
        SELECT insights FROM research_pair_insights
        WHERE pair=json_array(?,?,?,?) AND kind=?
          AND generation=(SELECT generation FROM research_current_snapshot)`, ...source.pair);
      if (saved) return readInsight(JSON.parse(saved.insights));
    } catch (error) {
      if (!/no such table:\s*(?:main\.)?research_(?:pair_insights|current_snapshot)\b/i.test(String(error))) throw error;
    }
  }
  const columns = (row: string) =>
    `SELECT ${row}id id,${row}kind kind,${row}group_id group_id,substr(${row}activity,1,4) year,(${row}kind='publication' AND json_extract(${row}record,'$.open_access.url') IS NOT NULL) open`;
  const { matches, args } = source.relevance
    ? { matches: columns("v.") + source.relevance.matches, args: source.relevance.args }
    : await filterSource(db, source).then(({ from, args }) => ({ matches: columns("") + from, args }));
  const found = await rows<InsightRow>(db, `WITH m AS MATERIALIZED (${matches} LIMIT ${cap + 1}) ${insightSql}`, ...args);
  return (found.find((row) => row.field === "matched")?.n ?? 0) > cap ? undefined : readInsight(found);
}

/**
 * A place in a date-ordered listing: the listing a page starts after or ends before, as
 * `date~id`, or `end` for the last page. A page reached by offset reads every row before it, so
 * page 1,200 cost about 50,000 rows; the page links carry a cursor and each page then costs what
 * the first does. A page number given alone still reads by offset.
 */
export type ListingCursor = { key: "after" | "before"; value: string };
const cursorPattern = /^[0-9T:.Z+ -]{0,40}~[^\u0000]{1,400}$/;
/** Takes the cursor out of a page's query, so no other link on the page repeats it. */
export function takeCursor(params: URLSearchParams): ListingCursor | undefined {
  const after = params.get("after");
  const before = params.get("before");
  params.delete("after");
  params.delete("before");
  if (after && cursorPattern.test(after)) return { key: "after", value: after };
  if (before && (before === "end" || cursorPattern.test(before))) return { key: "before", value: before };
  return undefined;
}

export const groupSample = 400;

/**
 * Preserve the count cutoff in index order. If it overflows, FTS can stream matches
 * from the entire index in score order, but cannot break ties by listing ID.
 * Fetch a margin beyond the group sample. Only use that window if every tie at
 * the sample boundary fits. Otherwise sort all matches by score and ID.
 *
 * LIMIT 0 keeps SQLite from scanning the unused branches. Only fetch record JSON
 * for the page and for exact insights, never for the ranking intermediates.
 */
export async function rankedOverview(db: ResearchDb, params: URLSearchParams, refs: Institution[]) {
  const sort = params.get("sort");
  if (pageNumber(params) !== 1 || (sort && sort !== "relevance")) return;
  const search = rankedMatches(params, refs);
  if (!search) return;

  type OverviewRow =
    | { field: "record"; kind: ListingKind; record: string; value: string }
    | { field: "count"; value: ListingKind; n: number; works: number }
    | InsightRow;
  const probeSize = groupSample + 160;
  const sampleLimit = `CASE WHEN n>${insightCap} THEN ${groupSample} ELSE ${insightCap} END`;
  const sql = `WITH candidate AS NOT MATERIALIZED (
      SELECT v.id,v.kind,v.group_id,s.rank score${search.matches}),
    counted AS MATERIALIZED (SELECT * FROM candidate LIMIT ${searchCountCap + 1}),
    totals AS MATERIALIZED (
      SELECT kind,count(*) n,count(DISTINCT group_id) works FROM counted GROUP BY kind),
    size AS MATERIALIZED (SELECT coalesce(sum(n),0) n FROM totals),
    probe AS MATERIALIZED (
      SELECT id,group_id,score FROM candidate ORDER BY score
      LIMIT (SELECT CASE WHEN n>${searchCountCap} THEN ${probeSize} ELSE 0 END FROM size)),
    boundary AS MATERIALIZED (
      SELECT CASE WHEN count(*)<${probeSize} THEN 1 ELSE
        (SELECT score FROM probe ORDER BY score LIMIT 1 OFFSET ${groupSample - 1})<max(score) END complete FROM probe),
    fallback AS MATERIALIZED (
      SELECT id,group_id,score FROM candidate ORDER BY score,id
      LIMIT (SELECT CASE WHEN complete THEN 0 ELSE ${groupSample} END FROM boundary)),
    within_cap AS MATERIALIZED (
      SELECT id,group_id,score FROM counted ORDER BY score,id
      LIMIT (SELECT CASE WHEN n>${searchCountCap} THEN 0 ELSE ${sampleLimit} END FROM size)),
    ranked AS MATERIALIZED (
      SELECT id,group_id,score FROM within_cap
      UNION ALL
      SELECT id,group_id,score FROM probe WHERE (SELECT complete FROM boundary)
      UNION ALL
      SELECT id,group_id,score FROM fallback
      ORDER BY score,id LIMIT (SELECT ${sampleLimit} FROM size)),
    page AS MATERIALIZED (SELECT id,score FROM ranked ORDER BY score,id LIMIT 24),
    m AS MATERIALIZED (
      SELECT t.id,t.group_id,l.kind,substr(l.activity,1,4) year,
        (l.kind='publication' AND json_extract(l.record,'$.open_access.url') IS NOT NULL) open
      FROM ranked t LEFT JOIN research_listings l ON l.id=t.id AND (SELECT n FROM size) BETWEEN 3 AND ${insightCap}),
    facets AS (${insightSql})
    SELECT 'record' field,p.id value,NULL n,l.kind,l.record,p.score,NULL works
      FROM page p JOIN research_listings l ON l.id=p.id
    UNION ALL SELECT field,value,n,NULL,NULL,NULL,NULL FROM facets
    UNION ALL SELECT 'count',kind,n,NULL,NULL,NULL,works FROM totals
    ORDER BY field,score,value`;
  const data = await rows<OverviewRow>(db, sql, ...search.args);
  const counts: KindCount[] = [], items: Listing[] = [], facets: InsightRow[] = [];
  for (const row of data) {
    if (row.field === "record") items.push(readListing({ ...row, id: row.value }));
    else if (row.field === "count") counts.push({ kind: row.value, n: row.n, works: row.works });
    else facets.push(row);
  }
  const counted = counts.reduce((n, c) => n + c.n, 0);
  const total = Math.min(counted, searchCountCap);
  const sampled = facets.find(row => row.field === "matched")?.n;
  if (items.length !== Math.min(24, total) || sampled !== (total > insightCap ? groupSample : total))
    throw Error("Inconsistent ranked directory page");
  const summary = readInsight(facets);
  return {
    result: { items, counts, page: 1, total, more: counted > searchCountCap },
    insight: total > 2 && total <= insightCap ? summary : undefined,
    groups: { counts: summary.counts, sampled },
  };
}

export function researchQuery(db: ResearchDb, params: URLSearchParams, refs: Institution[], cap = searchCountCap, cursor?: ListingCursor) {
  return withRecruitingIndex(params, (indexed) => researchQueryFrom(db, params, refs, cap, cursor, indexed));
}

async function researchQueryFrom(db: ResearchDb, params: URLSearchParams, refs: Institution[], cap: number, cursor: ListingCursor | undefined, indexed: boolean, canRetry = true): Promise<{
  items: Listing[];
  counts: KindCount[];
  page: number;
  total: number;
  more?: boolean;
  cursors?: { first: string; last: string };
}> {
  const source = searchSource(params, refs, cap, indexed);
  const { facetCount, stored, relevance } = source;
  const sort = params.get("sort");
  if (relevance && (!sort || sort === "relevance")) {
    // A search is ordered by full-text relevance unless another order is chosen.
    type Ranked = Pick<PageRow, "kind" | "record" | "id">;
    const requested = pageNumber(params);
    const pageOf = (counts: KindCount[]) => {
      const counted = counts.reduce((sum, row) => sum + row.n, 0), total = Math.min(counted, cap);
      // SQLite returns null-prototype rows. Match the plain records in a public JSON projection.
      return { counts: counts.map(row => ({ ...row })), page: Math.min(requested, Math.max(1, Math.ceil(total / 24))), total, more: counted > cap };
    };
    // Ranking one page ranks every match. Past page one, keep the order of every page a search can
    // show. The last one is full, so it can run past the count cap.
    if (requested > 1 && db.projections) {
      const { counts, ids } = await cachedProjection(db.projections, "directory-search", [relevance.matches, relevance.args, cap],
        () => currentGeneration(db), async () => {
          const [counts, ranked] = await batchRows<[KindCount, { id: string }]>(db, [
            [relevance.count, ...relevance.args],
            [`SELECT v.id${relevance.matches} ORDER BY s.rank,l.id LIMIT ?`, ...relevance.args, Math.ceil(cap / 24) * 24],
          ]);
          return { counts, ids: ranked.map(({ id }) => id) };
        }, keptSeconds);
      const shown = pageOf(counts);
      return { items: (await listingsById(db, ids.slice((shown.page - 1) * 24, shown.page * 24))).map(readListing), ...shown };
    }
    // The first page needs no count to choose its offset. Fetch both in one database call.
    const [counts, firstPage] = requested === 1 && db.batch
      ? await batchRows<[KindCount, Ranked]>(db, [
          [relevance.count, ...relevance.args],
          [relevance.sql, ...relevance.args, 0],
        ])
      : [await rows<KindCount>(db, relevance.count, ...relevance.args), undefined];
    const shown = pageOf(counts);
    const result = firstPage ?? await rows<Ranked>(db, relevance.sql, ...relevance.args, (shown.page - 1) * 24);
    return { items: result.map(readListing), ...shown };
  }
  const sortColumn = sortColumnFor(sort);
  const order = sortColumn + (sort === "name" ? " COLLATE NOCASE,id" : " DESC,id");
  if (facetCount > 1) {
    // Reuse the facet intersection for exact counts and the sorted page.
    // Keep large bylines out of the temporary table and fetch only the final page's records.
    const requested = pageNumber(params);
    type Total = { kind: ListingKind; n: number; works: number; record: null; id: null };
    const matching = async <T extends object>(page: number, size: number, shown: string) => {
      const { from, args } = await filterSource(db, source);
      const data = await rows<Total | (T & { n: null })>(
        db,
        `
        WITH matches AS MATERIALIZED (SELECT id,kind,group_id,${sortColumn} ${from}),
        totals AS (SELECT kind,count(*) n,count(DISTINCT group_id) works FROM matches GROUP BY kind),
        page AS (SELECT id,${sortColumn} FROM matches ORDER BY ${order} LIMIT ${size}
          OFFSET (SELECT ${size} * max(0,min(? - 1,(coalesce(sum(n),0)-1)/${size})) FROM totals))
        SELECT kind,n,works,NULL AS record,NULL AS ${sortColumn},NULL AS id FROM totals
        UNION ALL
        ${shown}
        ORDER BY n DESC,${order}`,
        ...args,
        page,
      );
      const counts = data.flatMap((row) => row.n === null ? [] : [{ kind: row.kind, n: row.n, works: row.works }]);
      return { counts, total: counts.reduce((sum, row) => sum + row.n, 0), shown: data.filter((row): row is T & { n: null } => row.n === null) };
    };
    const pageOf = (total: number) => Math.min(requested, Math.max(1, Math.ceil(total / 24)));
    // Reuse identical public lists across directory routes and API clients.
    // Key on resolved filters, including aliases, before choosing a query plan.
    const inputs = [source.from, source.args, order];
    const pair = sortColumn === "activity" || sortColumn === "added" ? source.pair : undefined;
    const saved = pair && await storedPairPage(db, pair, (requested - 1) * 24, sortColumn === "added");
    if (saved) return saved;
    if (requested > 1 && db.projections) {
      // Every page counts and sorts all the matches, so past page one keep the ids around it.
      const block = Math.floor(((requested - 1) * 24) / idBlock);
      const { counts, total, ids } = await cachedProjection(db.projections, "directory-facet-ids", [...inputs, block],
        () => currentGeneration(db), async () => {
          const { counts, total, shown } = await matching<{ id: string }>(block + 1, idBlock,
            `SELECT NULL,NULL,NULL,NULL,${sortColumn},id FROM page`);
          return { counts, total, ids: shown.map(({ id }) => id) };
        }, keptSeconds);
      // A page past the end shows the last one, as the query does.
      const page = pageOf(total), first = (page - 1) * 24 % idBlock;
      return { counts, total, page, items: (await listingsById(db, ids.slice(first, first + 24))).map(readListing) };
    }
    return cachedProjection(db.projections, "directory-facets", inputs, () => currentGeneration(db), async () => {
      const { counts, total, shown } = await matching<Pick<PageRow, "kind" | "record" | "id">>(requested, 24,
        `SELECT l.kind,NULL,NULL,l.record,l.${sortColumn},l.id FROM page JOIN research_listings l USING(id)`);
      return { counts, total, page: pageOf(total), items: shown.map(readListing) };
    });
  }
  const known = stored ? await storedCounts(db, stored.scope, stored.kind) : undefined;
  // With stored counts the choice waits until the listing order is known to need it.
  const checkCounts = canRetry && !!source.orderedFacet &&
    (!!db.projections || (!!source.orderedFacet.kind && source.orderedFacet.args[0] === "label"));
  const plan = known ? undefined : await filterSource(db, source, checkCounts);
  let { from, args } = plan ?? source;
  const countSql = "SELECT kind,count(*) n,count(DISTINCT group_id) works" + from + " GROUP BY kind";
  // The first page of a live search has a fixed offset. Unless its count can
  // change the ordering plan, request the records alongside the exact totals.
  if (!known && !source.orderedFacet && pageNumber(params) === 1 && db.batch) {
    const [counts, items] = await batchRows<[KindCount, Pick<PageRow, "kind" | "record" | "id">]>(db, [
      [countSql, ...args],
      [sortedPage("kind,record,id", from, order, "24"), ...args, 0],
    ]);
    return { items: items.map(readListing), counts, page: 1, total: counts.reduce((sum, row) => sum + row.n, 0) };
  }
  const countMatches = () => rows<KindCount>(db, countSql, ...args);
  // Reuse the exact listing and distinct-work counts across sorts and pages.
  // Multi-value filters count the union once even when a listing matches twice.
  const counts = known?.counts ?? plan?.exactCounts ?? (plan?.generation
    ? await cachedProjection(db.projections, "directory-union-counts", [source.from, source.args],
        async () => plan.generation, countMatches)
    : await countMatches());
  const total = counts.reduce((sum, row) => sum + row.n, 0);
  const pages = Math.max(1, Math.ceil(total / 24));
  // A cursor needs stored totals for the page count and a date column that is never empty of a
  // value to compare: `original` can be null.
  const dated = sortColumn === "activity" || sortColumn === "added";
  const cursors = (shown: { id: string; at: string }[]) => {
    const marks = dated ? shown.map((row) => `${row.at}~${row.id}`) : [];
    return marks.length && marks.every((mark) => cursorPattern.test(mark)) ? { cursors: { first: marks[0]!, last: marks[marks.length - 1]! } } : {};
  };
  // Past the first page only: a cursor on page 1 would show other rows under the landing address.
  const keyed = cursor && known && dated && (cursor.value === "end" || pageNumber(params) > 1) ? cursor : undefined;
  const toEnd = keyed?.value === "end";
  const backward = keyed?.key === "before";
  const page = toEnd ? pages : Math.min(pageNumber(params), pages);
  const split = keyed && !toEnd ? keyed.value.indexOf("~") : -1;
  const at = split < 0 ? undefined : { date: keyed!.value.slice(0, split), id: keyed!.value.slice(split + 1) };
  // Read in index order the condition starts the scan at the cursor. Collected by facet or kind
  // first, the unary plus keeps SQLite from starting at the date or the id instead.
  const beyond = (plus: string) => at && {
    sql: backward
      ? `${plus}${sortColumn}>=? AND (${plus}${sortColumn}>? OR ${plus}id<?)`
      : `${plus}${sortColumn}<=? AND (${plus}${sortColumn}<? OR ${plus}id>?)`,
    args: [at.date, at.date, at.id],
  };
  const read = backward ? `${sortColumn} ASC,id DESC` : order;
  const scan = known && orderedScan(stored!, known, total, read, keyed ? 24 : page * 24, beyond(""));
  const offset = (page - 1) * 24;
  const tail = canRetry && known && !keyed && dated && page === pages && shortTail(stored!, known, total, offset, sortColumn, 24);
  if (tail) {
    const result = await rows<{ kind: ListingKind; record: string; id: string; at: string }>(
      db, pageByIds(`kind,record,id,${sortColumn} at`, tail.sql, order), ...tail.args);
    if (result.length === Math.min(24, total - offset))
      return { items: result.map(readListing), counts, page, total, ...cursors(result) };
    // If membership changed after loading totals, resolve the page against the
    // current data instead of using an offset calculated from the old total.
    return researchQueryFrom(db, params, refs, cap, cursor, indexed, false);
  }
  // Reaching one page of a long list means sorting every match or stepping over every earlier one.
  // Keep the ids around it for the pages beside it. Page one, and the first pages in index order,
  // are cheap. The counts above were read with the generation that the kept ids belong to.
  if (known && !keyed && db.projections && page > 1 && total > 1000 && (!scan || page > 20)) {
    const block = Math.floor(offset / idBlock), start = block * idBlock;
    const ids = await cachedProjection(db.projections, "directory-list", [stored, order, block], async () => known.generation,
      () => idRun(db, source, known, total, sortColumn, start), keptSeconds);
    const result = await listingsById(db, ids.slice(offset - start, offset - start + 24));
    return { items: result.map(readListing), counts, page, total, ...cursors(result.map((row) => ({ id: row.id, at: row[sortColumn as "activity" | "added"] }))) };
  }
  if (known?.kindFirst && !scan && source.byKind) ({ from, args } = source.byKind);
  // A withdrawal can invalidate the count between planning and reading the page.
  // Retry once without stored or cached facet counts if the snapshot changed.
  const checkedPage = async (result: Results) => {
    if (plan?.generation && await currentGeneration(db) !== plan.generation)
      return researchQueryFrom(db, params, refs, cap, cursor, indexed, false);
    return result;
  };
  const ordered = source.orderedFacet;
  // The exact live total is already available. For a broad union, use the index
  // near either end of the list. Rare values and deep middle pages still use the
  // facet index and sort ids before reading records.
  const size = Math.min(24, total - offset), after = total - offset - size;
  const nearer = Math.min(offset, after);
  const everything = plan?.everything;
  // At the observed match rate, walking the listing index should visit less than
  // half the matches the collecting plan would sort. Also require a dense scope:
  // dates can be clustered, and the directory-wide rate is only an estimate.
  if (ordered && dated && everything && total >= 6000 && total * 8 >= everything
      && 2 * (nearer + size) * everything < total * total) {
    const indexOrder = after < offset ? `o.${sortColumn} ASC,o.id DESC` : `o.${sortColumn} DESC,o.id`;
    const ids = orderedIds(sortColumn, indexOrder, ordered.filter, ordered.kind) + " LIMIT ? OFFSET ?";
    const result = await rows<PageRow>(db, pageByIds("kind,record,id", ids, order),
      ...ordered.args, ...(ordered.kind ? [ordered.kind] : []), size, nearer);
    return checkedPage({ items: result.map(readListing), counts, page, total });
  }
  // The whole directory has nothing to collect first, so its cursor starts the index scan too.
  const collected = beyond(/ WHERE /.test(from) ? "+" : "");
  const result = await rows<{ kind: Listing["kind"]; record: string; id: string; at: string }>(
    db,
    scan
      ? `SELECT kind,record,id,${sortColumn} at${scan.sql} LIMIT ? OFFSET ?`
      : sortedPage(`kind,record,id,${sortColumn} at`, from, read, "?", collected?.sql),
    ...(scan ? scan.args : [...args, ...(collected?.args ?? [])]),
    toEnd ? total - 24 * (pages - 1) || 24 : 24,
    keyed ? 0 : offset,
  );
  // A cursor whose listing has since left the list can run past either end; the page number still says where to read.
  if (keyed && !result.length && total) return researchQuery(db, params, refs, cap);
  if (backward) result.reverse();
  return checkedPage({ items: result.map(readListing), counts, page, total, ...(known ? cursors(result) : {}) });
}
export type Results = Awaited<ReturnType<typeof researchQuery>>;

/** How many listings a result holds, in words; "More than 2,000 listings" past the count cap. */
export function resultCount(data: Pick<Results, "counts" | "more" | "total">, withVersions = false) {
  return data.more ? `More than ${count(data.total)} listings` : kindCounts(data.counts, withVersions);
}

export function projectQuery(
  catalog: DirectoryCatalog,
  removed: Set<string>,
  params: URLSearchParams,
  options: Options,
  refs: Institution[] = [],
): Results {
  const query = new URLSearchParams(params);
  for (const key of fields) {
    const values = query.getAll(key);
    query.delete(key);
    for (const value of values) {
      const ref = key === "institution" ? institutionFor(refs, value) : undefined;
      for (const name of ref ? [ref.name, ...ref.aliases] : [options[key].get(facetSlug(value)) ?? value])
        query.append(key, name);
    }
  }
  query.set("sort", "added");
  const result = catalog.list(removed, query, new Date());
  if (params.get("kind") && params.get("kind") !== "project") return { items: [], total: 0, page: 1, counts: [] };
  return {
    items: result.projects.map((record) => ({ kind: "project", record })),
    page: result.query.page,
    total: result.matchCount,
    counts: [{ kind: "project", n: result.matchCount, works: result.matchCount }],
  };
}

export const topicPath = (topic: string) => "/discover/topic/" + facetSlug(topic);
/** A health topic links to its landing page. Other topic labels are plain text. */
export function topicLink(topic: string) {
  return healthTopic(topic) ? `<a href="${html(topicPath(topic))}">${html(topic)}</a>` : `<span>${html(topic)}</span>`;
}
/** What the label rests on, so one sentence never reads the same under Verified and Listed. */
function matchedPlace(p: Pick<Publication, "label" | "counties">) {
  if (p.label === "Verified") return p.counties.length ? ` Matched place: ${p.counties.map((c) => c + " County").join(", ")}.` : "";
  return " No place in the nine counties matched, so the site is unclear.";
}

function evidence(p: Publication) {
  return `${regionalLabel(p)} ${html(p.connection)}${html(matchedPlace(p))} ${externalLink(p.source, "Affiliation source")}`;
}
/** A venue on a card drops the subtitle after " : " that catalogues append; the page shows it whole. */
function cardVenue(venue: string) {
  const short = venue.split(" : ")[0].trim();
  return `<span class="record-venue"${short !== venue ? ` title="${html(venue)}"` : ""}>${html(short || venue)}</span>`;
}
/** Start folded unless the disclosure would hide a selected institution. */
function affiliations(ids: string[], selected?: ReadonlySet<string>) {
  const [first, ...others] = institutionLinks(ids);
  if (!others.length) return first ?? "";
  const open = selected && ids.some((id, i) => i > 0 && selected.has(id));
  return `${first} <details class="more-institutions"${open ? " open" : ""}><summary>+${count(others.length)} <span class="sr-only">other ${others.length === 1 ? "institution" : "institutions"}</span></summary> ${others.join(", ")}</details>`;
}
function publicationRecord(p: Publication, words?: string[], selected?: ReadonlySet<string>) {
  return `<li class="record record-publication${p.retracted ? " is-retracted" : ""}">
    <h3 class="record-title"><a href="${html(pubPath(p.id))}">${markedTitle(displayTitle(p), words)}</a></h3>
    ${cardMeta(kindIcon("publication", publicationType(p.type)), [
      p.retracted && '<strong class="retracted">Retracted</strong>',
      p.venue && cardVenue(p.venue),
      partialDate(p.published) && `<span class="nowrap">${partialDate(p.published)}</span>`,
      whereItem(countyGlyph(p.counties), affiliations(p.institutions, selected)), evidenceMark(p.label, p.institutions.length > 0),
    ], topicTag(topicLink(p.topic)))}
  </li>`;
}
const studyNames: Record<string, string> = {
  INTERVENTIONAL: "Interventional trial",
  OBSERVATIONAL: "Observational study",
  EXPANDED_ACCESS: "Expanded access",
};
export function registryLabel(value: string) {
  return studyNames[value] ?? value.toLowerCase().replaceAll("_", " ").replace(/^./, (s) => s.toUpperCase());
}
/** The registry's study status applies across all sites, including those outside this region. */
export function regionalRecruitment(study: Pick<ClinicalStudy, "sites" | "status">) {
  const sites = study.sites ?? [];
  const recruiting = sites.filter(site => site.status === "RECRUITING").length;
  if (recruiting) {
    const marked = sites.length === 1 ? "One Delaware Valley site marked recruiting"
      : `${count(recruiting)} of ${count(sites.length)} Delaware Valley sites marked recruiting`;
    return study.status === "RECRUITING" ? marked : `${marked}. Confirm with the study team.`;
  }
  if (study.status !== "RECRUITING") return "";
  if (!sites.some(site => site.status)) return "Regional site status unavailable";
  return "No listed Delaware Valley site marked recruiting";
}
/** Preserve the complete regional site list alongside the subset supporting this query. */
export function studyListing(study: ClinicalStudy, filter?: URLSearchParams) {
  const counties = filter?.getAll("county").filter(Boolean).slice(0, 15).map(facetSlug) ?? [];
  const needle = filter?.get("site")?.trim().slice(0, 120).toLowerCase() || "";
  const recruiting = filter?.get("local_recruiting") === "1";
  if (filter?.get("kind") !== "study" || (!counties.length && !needle && !recruiting)) return study;
  const matching_sites = (study.sites ?? []).filter(s => (!recruiting || s.status === "RECRUITING") &&
    (!counties.length || counties.includes(facetSlug(s.county))) &&
    [s.facility, s.city, s.zip].join(" ").toLowerCase().includes(needle));
  return { ...study, matching_sites };
}

function studyRecord(study: ClinicalStudy, words?: string[], filter?: URLSearchParams, selected?: ReadonlySet<string>) {
  const local = regionalRecruitment(study);
  const recruitingOnly = filter?.get("local_recruiting") === "1";
  // The listing reader has already projected these sites and stripped its private version.
  const matches = filter ? studyListing(study, filter).matching_sites ?? [] : [];
  const first = matches[0];
  const location = first && [first.facility, first.city, first.state, first.zip].filter(Boolean).join(", ");
  return `<li class="record record-study">
    <h3 class="record-title"><a href="${studyPath(study.id)}">${markedTitle(study.title, words)}</a></h3>
    <p class="study-status">Registry status <strong>${html(registryLabel(study.status))}</strong> overall${local ? " · " + html(local) : ""}</p>
    ${first ? `<p class="study-status"><strong>${recruitingOnly ? "Recruiting site" : "Matching site"}</strong> · ${html(location!)}${recruitingOnly ? "" : " · Site status " + (first.status ? html(registryLabel(first.status)) : "unavailable")}${matches.length > 1 ? ` · <a href="${studyPath(study.id)}#local-sites">${matches.length - 1} more matching</a>` : ""}</p>` : ""}
    ${cardMeta(kindIcon("study", registryLabel(study.type)), [
      `<span class="nowrap">${html(study.id)}</span>`,
      ...sourceDates(["First posted", study.first_posted], ["Updated", study.last_updated]),
      ...sourceDates(["Source checked", study.checked]),
      study.sponsor?.name ? `<span>Sponsor ${html(study.sponsor.name)}</span>` : "",
      study.enrollment ? `<span class="nowrap">Enrollment ${html(enrollmentText(study))}</span>` : "",
      whereItem(countyGlyph(study.counties), study.institutions.length ? affiliations(study.institutions, selected) : namedLinks(countyLinks(study.counties, true))),
      // Every listed study is Verified by its registry site, so the word would repeat on every card.
    ])}
  </li>`;
}
const dataTypes: Record<string, [string, string]> = {
  "gene expression": ["Gene expression", "Gene expression data"],
  sequencing: ["Sequencing", "Sequencing data"],
  "single-cell": ["Single-cell", "Single-cell data"],
  structure: ["Structure", "Structural data"],
  proteomics: ["Proteomics", "Proteomics data"],
  metabolomics: ["Metabolomics", "Metabolomics data"],
  imaging: ["Imaging", "Imaging data"],
  "clinical and survey": ["Clinical and survey", "Clinical and survey data"],
  other: ["Other", "Dataset"],
};
/** The data type as a filter choice (short) or as the kind line of a card (long). */
export const dataTypeLabel = (type: string, long = false) =>
  dataTypes[type]?.[long ? 1 : 0] ?? (type ? type[0].toUpperCase() + type.slice(1) : "Dataset");
export const accessLevels: Record<Access, { name: string; explain: string }> = {
  open: { name: "Open", explain: "Anyone can download the files, with no account or application." },
  registration: { name: "Registration", explain: "Free to download after you create an account or accept the repository’s terms of use." },
  controlled: {
    name: "Controlled",
    explain: "You apply for access, and a data access committee reviews the request. Approval can take weeks and usually requires an institutional agreement.",
  },
};
/** The access level as a small tag with its padlock or key icon. */
export function accessTag(access: string) {
  const level = accessLevels[access as Access];
  if (!level) return "";
  return `<span class="access-tag access-${access}" title="${html(level.explain)}">${icon(("access-" + access) as IconName)}${html(level.name)}</span>`;
}
const accessionLinks: [RegExp, (v: string) => string][] = [
  [/^GSE[0-9]+$/, (v) => "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=" + v],
  [/^PRJ[A-Z]{2}[0-9]+$/, (v) => "https://www.ncbi.nlm.nih.gov/bioproject/" + v],
  [/^[SED]R[PRSX][0-9]+$/, (v) => "https://www.ncbi.nlm.nih.gov/sra/?term=" + v],
  [/^phs[0-9]{6}(\.v[0-9]+\.p[0-9]+)?$/, (v) => "https://www.ncbi.nlm.nih.gov/projects/gap/cgi-bin/study.cgi?study_id=" + v],
  [/^EGA[SD][0-9]{11}$/, (v) => (v.startsWith("EGAS") ? "https://ega-archive.org/studies/" : "https://ega-archive.org/datasets/") + v],
  [/^PXD[0-9]{6}$/, (v) => "https://www.ebi.ac.uk/pride/archive/projects/" + v],
  [/^E-[A-Z]{4}-[0-9]+$/, (v) => "https://www.ebi.ac.uk/biostudies/arrayexpress/studies/" + v],
  [/^[0-9][A-Za-z0-9]{3}$/, (v) => "https://www.rcsb.org/structure/" + v],
  [/^10\.[0-9]{4,}\/\S+$/, (v) => "https://doi.org/" + v.split("/").map(encodeURIComponent).join("/")],
];
/** An accession linked to its repository record when its form is known, otherwise plain text. */
export function accessionLink(value: string) {
  const known = accessionLinks.find(([pattern]) => pattern.test(value));
  return (known && externalLink(known[1](value), value)) || html(value);
}
const mainId = (d: Dataset) => d.accessions[0] ?? d.id.slice(d.id.indexOf(":") + 1);
/**
 * Dated facts for a card, each with its label, at the source's precision. A later date equal to
 * the one before it is left out, so a record changed only on its first day shows one date.
 */
export function sourceDates(...dates: [string, string | null | undefined][]) {
  return dates.map(([label, value], i) => {
    const shown = partialDate(value);
    if (!shown || (i > 0 && value === dates[i - 1][1])) return "";
    return `<span class="nowrap">${html(label)} ${shown}</span>`;
  });
}
const countyLinks = (names: string[], long = false) =>
  names.map((c) => `<a href="/discover/county/${facetSlug(c)}">${html(long ? c + " County" : c)}</a>`);
/** Access on a card's meta line: plain words, explained on the dataset's page. */
const accessWords: Record<Access, string> = { open: "Open access", registration: "Registration required", controlled: "Controlled access" };
const accessText = (access: string) => accessWords[access as Access] ?? "";
const datasetKind = (d: Dataset) => kindIcon("dataset", dataTypeLabel(d.data_type, true));
function datasetRecord(d: Dataset, words?: string[], selected?: ReadonlySet<string>) {
  const more = d.accessions.length > 1 ? ` <span class="meta-more">+${count(d.accessions.length - 1)}</span>` : "";
  return `<li class="record record-dataset">
    <h3 class="record-title"><a href="${html(datasetPath(d.id))}">${markedTitle(d.title, words)}</a></h3>
    ${cardMeta(datasetKind(d), [
      `<span class="record-repository">${html(d.repository)} ${html(mainId(d))}${more}</span>`,
      ...sourceDates(["Released", d.released]),
      accessText(d.access),
      whereItem(countyGlyph(d.counties), d.institutions.length ? affiliations(d.institutions, selected) : namedLinks(countyLinks(d.counties, true))),
      evidenceMark(d.label),
    ], topicTag(topicLink(d.topic)))}
    ${d.summary ? `<p class="record-summary">${html(d.summary)}</p>` : ""}
  </li>`;
}
/** Where a public dataset applies: every county at once, or the named ones linked to their pages. */
function regionalPlaces(names: string[]) {
  if (names.length === counties.length) return "All nine counties";
  return namedLinks(countyLinks(names.map((c) => counties.find((item) => facetSlug(item.name) === facetSlug(c))?.name ?? c), true));
}
function regionalDataCard(d: RegionalData, words?: string[], commons = false) {
  const topic = d.topic.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase());
  const explore = regionalDataLinks(d, commons);
  return `<li class="record record-regional">
    <h3 class="record-title"><a href="${html(regionalDataPath(d.id))}">${markedTitle(d.title, words)}</a></h3>
    ${cardMeta(kindIcon("regional", "Regional data"), [
      `<span class="record-repository">${html(d.publisher)}</span>`,
      d.granularity && html(d.granularity), d.time_span && html(d.time_span),
      ...sourceDates(["First published", d.publisher_created], ["Last updated", d.publisher_updated]),
      d.update_cadence && `Updated ${html(d.update_cadence.toLowerCase())}`,
      accessText(d.access), whereItem(countyGlyph(d.counties), regionalPlaces(d.counties)),
    ], topicTag(topicLink(topic)))}
    ${d.summary ? `<p class="record-summary">${html(d.summary)}</p>` : ""}
    ${explore ? `<p class="regional-explore">${explore}</p>` : ""}
  </li>`;
}

const numberText = (n: number) => n.toLocaleString("en-US");
/** The period the rows themselves cover, at the precision the data gives. */
function periodText(period: RegionalProfile["period"]) {
  if (!period) return "";
  const start = partialDateText(period.start), end = partialDateText(period.end);
  return start === end ? html(start) : `${html(start)}–${html(end)}`;
}
const platformNames: Record<string, string> = {
  socrata: "Socrata open data API", arcgis: "ArcGIS REST API", carto: "CARTO SQL API", ckan: "CKAN DataStore API",
  census: "Census Data API", csv: "CSV download", document: "Document",
};
/** What a dataset contains: its rows, in the region and in all, and the publisher's field dictionary. */
function regionalContents(d: PublicRegionalData) {
  const profile = d.profile;
  if (!profile) return "";
  if (profile.platform === "document")
    return `<section class="record-section" aria-labelledby="regional-contents-title">
      <h2 id="regional-contents-title">What's in it</h2>
      <p>This resource is a published document, so it has no machine-readable fields to list. Its tables are inside the document.</p>
    </section>`;
  const rows = profile.regional_row_count !== null && profile.row_count !== null && profile.row_count !== profile.regional_row_count
    ? `${numberText(profile.regional_row_count)} in the nine-county region, of ${numberText(profile.row_count)} in the full dataset`
    : profile.regional_row_count !== null ? `${numberText(profile.regional_row_count)}, all in the region` : "";
  const fields = profile.fields ?? [];
  const shown = fields.length < profile.field_count ? `The first ${numberText(fields.length)} of ${numberText(profile.field_count)} fields` : `${numberText(profile.field_count)} fields`;
  const table = fields.length ? `<details class="field-dictionary"${fields.length <= 12 ? " open" : ""}>
        <summary>${shown}, as the publisher describes them</summary>
        <div class="table-scroll"><table>
          <thead><tr><th scope="col">Field</th><th scope="col">Description</th><th scope="col">Type</th></tr></thead>
          <tbody>${fields.map((f) => `<tr><th scope="row"><code>${html(f.name)}</code></th><td>${html([f.label, f.description].filter(Boolean).join(". ")) || "<span class=\"muted\">Not described</span>"}</td><td>${html(f.type)}</td></tr>`).join("")}</tbody>
        </table></div>
      </details>` : "";
  return `<section class="record-section" aria-labelledby="regional-contents-title">
      <h2 id="regional-contents-title">What's in it</h2>
      <dl class="facts">
        ${rows ? `<div><dt>Rows</dt><dd>${rows}</dd></div>` : ""}
        <div><dt>Fields</dt><dd>${numberText(profile.field_count)}</dd></div>
        ${profile.platform ? `<div><dt>Source API</dt><dd>${html(platformNames[profile.platform] ?? profile.platform)}</dd></div>` : ""}
      </dl>
      ${table}
      ${profile.checked ? `<p class="record-note">Read from the publisher's metadata on ${timestamp(profile.checked) || html(profile.checked)}.</p>` : ""}
    </section>`;
}
/** Plain text with its https addresses linked. */
const linkText = (text: string) =>
  text.split(/(https:\/\/[^\s]+?)(?=[.,;)]?(?:\s|$))/).map((part, i) => i % 2 ? externalLink(part, part.replace(/^https:\/\//, "")) || html(part) : html(part)).join("");
/** Tested in-region queries and short code to load them. */
function regionalQueries(d: PublicRegionalData) {
  const profile = d.profile;
  if (!profile?.queries?.length || profile.platform === "document") return "";
  const snippets = useSnippets(profile);
  const paging = pagingNote(profile);
  const links = [
    profile.sample && profile.sample !== profile.queries[0] ? externalLink(profile.sample, "Preview five rows from the region ↗") : "",
    ...profile.queries.map((url, i) => externalLink(url, profile.platform === "csv" ? "Download the full file ↗" : profile.queries!.length > 1 ? `All rows for the region, part ${i + 1} ↗` : "All rows for the region ↗")),
  ].filter(Boolean);
  return `<h3>Query the regional rows</h3>
      <p>${links.join(" · ")}</p>
      ${profile.note ? `<p>${linkText(profile.note)}</p>` : ""}
      ${paging ? `<p>${html(paging)}</p>` : ""}
      ${snippets.map((s) => `<details class="use-snippet"><summary>${s.language}</summary><pre><code>${html(s.code)}</code></pre></details>`).join("")}`;
}

/** Cards share the same supported dataset routes as the individual record. */
export function regionalDataLinks(d: Pick<RegionalData, "id">, enabled: boolean, total?: number) {
  const kind = commonsDatasets[d.id];
  if (!enabled || !kind || total === 0) return "";
  const sites = kind === "places";
  const noun = sites ? "site" : "measure";
  const label = total === undefined ? (sites ? "View sites" : "Explore values")
    : `${sites ? "View" : "Explore"} ${count(total)} ${noun}${total === 1 ? "" : "s"}`;
  return `<a href="${dataCommonsPath}?${sites ? "places" : "dataset"}=${encodeURIComponent(d.id)}"${total === undefined ? "" : ' class="button primary"'}>${label}</a>`;
}

/** The catalog counts measures, not observations. Site datasets carry their full site count. */
export async function regionalCatalogCount(db: CommonsDb, id: string) {
  const kind = commonsDatasets[id];
  if (!kind) return 0;
  const sql = kind === "places"
    ? "SELECT row_count AS n FROM datasets WHERE id=? AND kind='places'"
    : "SELECT count(*) AS n FROM measures m JOIN datasets d ON d.id=m.dataset_id WHERE m.dataset_id=? AND d.kind='observations'";
  try {
    const { results } = await db.prepare(sql).bind(id).all<{ n: number }>();
    const total = results[0]?.n ?? 0;
    return Number.isSafeInteger(total) && total > 0 ? total : 0;
  } catch {
    // The publisher record stays available if the separate Commons database is offline.
    return 0;
  }
}

export function renderRegionalData(d: PublicRegionalData, total = 0) {
  const value = (v: string | null | undefined) => v ? html(v) : "Not stated";
  const field = (name: string, content: string) => `<div><dt>${name}</dt><dd>${content}</dd></div>`;
  const countyNames = d.counties.map(c => counties.find(item => facetSlug(item.name) === facetSlug(c))?.name ?? c);
  const topic = d.topic.replaceAll("-", " ").replace(/^./, c => c.toUpperCase());
  const level = accessLevels[d.access];
  const explore = regionalDataLinks(d, total > 0, total);
  const source = externalLink(d.url, "View public record ↗", explore ? "button secondary" : "button primary");
  const api = d.api ? `${externalLink(d.api.url, d.api.type) || html(d.api.type)}` : "Not stated";
  const comparison = d.id === "regional:cms-hospital-hai-2026-11" ? ["?view=infections", "Compare hospital infections"]
    : /^regional:cms-hospital-cost-report-\d{4}$/.test(d.id) ? ["?view=finances#facilities", "Compare hospital cost reports"]
    : d.id === "regional:irs-990-hospital-filings" ? ["?view=finances", "Explore filing organizations"] : null;
  const covers = periodText(d.profile?.period ?? null) || value(d.time_span);
  return `<article class="frame page record-page dataset-page regional-page">
    <nav class="breadcrumb" aria-label="Breadcrumb"><a href="${browsePath}">Directory</a><span aria-hidden="true">/</span><a href="${datasetsPath}?kind=regional-data">Regional data</a>${recordBack(datasetsPath + "?kind=regional-data")}</nav>
    <header class="record-head">
      <p class="record-kind">${kindIcon("regional", "Regional data")}<span>${html(d.publisher)}</span></p>
      <h1>${html(d.title)}</h1>
      <p class="lede">${html(d.summary)}</p>
      <p class="record-actions">${explore} ${source}</p>
    </header>
    <div class="record-body">
      <section class="record-section" aria-labelledby="regional-coverage-title">
        ${recordSectionHeading("regional-coverage-title", "Coverage")}
        <dl class="facts">
          ${field("Counties", countyNames.length ? countyLinks(countyNames).join(", ") : "Not stated")}
          ${field("Topic", topicLink(topic))}
          ${field("Granularity", value(d.granularity))}
          ${field("Data covers", covers)}
          ${field("First published", partialDate(d.publisher_created) || "Not stated by the publisher")}
          ${field("Last updated by publisher", partialDate(d.publisher_updated) || "Not stated by the publisher")}
          ${field("Update cadence", value(d.update_cadence))}
        </dl>
      </section>
      <section class="record-section" aria-labelledby="regional-get-title">
        <h2 id="regional-get-title">How to get it</h2>
        <dl class="facts">
          ${field("Access", level ? `${accessTag(d.access)} <span class="access-explain">${html(level.explain)}</span>` : "Not stated")}
          ${field("Portal", value(d.portal))}
          ${field("Formats", value(d.formats?.join(", ")))}
          ${field("API", api)}
          ${field("License", value(d.license))}
        </dl>
        ${recordDetails(d.checked, [
          ["Listing ID", html(d.id)],
          ["Metadata reviewed", d.metadata_reviewed !== d.checked && (timestamp(d.metadata_reviewed) || value(d.metadata_reviewed))],
        ], d.metadata_reviewed === d.checked ? "Source and metadata checked" : "Source checked")}
      </section>
    </div>
    <section class="record-section" aria-labelledby="regional-use-title">
      <h2 id="regional-use-title">How to use it</h2>
      <p>${html(d.how_to_use.step)} ${externalLink(d.how_to_use.url, "Open the starter query or download ↗")}</p>
      ${d.how_to_use.caveats.length ? `<h3>Before you use it</h3><ul>${d.how_to_use.caveats.map(c => `<li>${html(c)}</li>`).join("")}</ul>` : ""}
      ${regionalQueries(d)}
      ${explore ? `<p>Query these ${commonsDatasets[d.id] === "places" ? "sites" : "measures"} through the <a href="${dataCommonsPath}#api">Data Commons API</a>.${comparison ? ` <a href="${dataCommonsPath}${comparison[0]}">${comparison[1]}</a>.` : ""}</p>` : ""}
      <h3>How to cite</h3><p>${html(d.how_to_use.citation)} ${copyRecordText(d.how_to_use.citation)}</p>
    </section>
    ${regionalContents(d)}
    ${d.papers?.length ? `<section class="record-section"><h2>Publications</h2><ul class="plain-list">${d.papers.map(p => `<li><a href="${html(pubPath(p.id))}">${html(p.title)}</a></li>`).join("")}</ul></section>` : ""}
    ${feedbackBlock(regionalDataPath(d.id), contactLink("Request removal by email", undefined, `Directory removal request for ${d.id}`), d.title)}
  </article>`;
}

/** A paper a dataset names, linked to its directory page when the paper is listed. */
export type DatasetPaper = { id: string; title?: string; relation?: "produced" | "linked" };
function paperLink(paper: DatasetPaper) {
  if (paper.title) return `<a href="${html(pubPath(paper.id))}">${html(displayTitle({ title: paper.title }))}</a>`;
  const doi = /^doi:(10\..+)$/.exec(paper.id)?.[1];
  return doi ? accessionLink(doi) : html(paper.id);
}

/** What an archive says about reuse when a record sets no license of its own. */
const ncbiTerms = ["No license set. NCBI places no restrictions on use; the submitter may hold rights.", "https://www.ncbi.nlm.nih.gov/home/about/policies/"] as const;
const emblTerms = ["No license set. EMBL-EBI adds no restriction beyond those of the data owner.", "https://www.ebi.ac.uk/about/terms-of-use/"] as const;
const archiveTerms: Record<string, readonly [string, string]> = {
  geo: ncbiTerms, bioproject: ncbiTerms, sra: ncbiTerms, dbgap: ncbiTerms, arrayexpress: emblTerms, emdb: emblTerms,
};
function datasetLicense(d: Dataset) {
  if (d.license) return html(d.license);
  const terms = archiveTerms[d.id.split(":")[0]!] ?? archiveTerms[d.repository.toLowerCase()];
  return terms ? `${html(terms[0])} ${externalLink(terms[1], "Archive terms")}`
    : '<span class="muted">Not stated in the record</span>. Check the repository’s reuse terms.';
}

/** Keep a real description. The importer can otherwise repeat (or truncate) the title. */
function datasetDescription(d: Dataset) {
  const normalize = (s: string) => s.trim().replace(/\s+/g, " ").replace(/\.+$/, "").toLowerCase();
  const title = normalize(d.title);
  const summary = normalize(d.summary).replace(/^(research dataset|data from)\s*:\s*/, "");
  if (summary && summary !== title && !(summary.endsWith("…") && title.startsWith(summary.slice(0, -1)))) return d.summary;
  return [d.format, d.size, accessText(d.access)].filter(Boolean).join(" · ");
}

const citationText = (parts: (string | null | undefined)[], identifier: string) =>
  [...parts.filter((part): part is string => !!part).map(part => /[.!?]$/.test(part) ? part : part + "."), identifier].join(" ");

export function renderDataset(d: Dataset, refs: Institution[], papers: DatasetPaper[], similar: Listing[] = [], catalog?: DirectoryCatalog) {
  const entity = (kind: string, key: string, name: string) =>
    `<a href="/discover/${kind}/${encodeURIComponent(key)}">${html(name)}</a>`;
  const places = d.institutions.map((id) => entity("institution", id, refs.find((ref) => ref.id === id)?.name ?? id));
  const counties = d.counties.map((c) => entity("county", facetSlug(c), c + " County"));
  const level = accessLevels[d.access];
  const contents = [d.size, d.format].filter(Boolean).map((v) => html(v!)).join(" · ");
  const ids = d.accessions.length ? d.accessions : [mainId(d)];
  const citation = citationText([d.title + " [dataset]", d.repository, partialDateText(d.released)],
    ids.map(id => id.startsWith("10.") ? "https://doi.org/" + id : id).join(", "));
  const produced = papers.filter((p) => p.relation === "produced");
  const linked = papers.filter((p) => !produced.includes(p));
  const cite = [...produced.map(paperLink), html(d.repository + " " + ids.join(", "))];
  const get: [string, string][] = [
    ["Access", `${accessTag(d.access)}<span class="access-explain">${html(level?.explain ?? "")}</span>`],
    [ids.length === 1 ? "ID" : "IDs", `${ids.map(accessionLink).join(", ")} ${copyRecordText(citation)}`],
    ["Repository", externalLink(d.url, d.repository) || html(d.repository)],
    ["Contents", contents || '<span class="muted">Size and format unavailable</span>'],
    ["License", datasetLicense(d)],
    !d.released && d.registered ? ["Registered", partialDate(d.registered)]
      : ["Released", partialDate(d.released) || '<span class="muted">No release date on record</span>'],
    ["How to cite", `<ol class="cite-list">${cite.map((c) => `<li>${c}</li>`).join("")}</ol>`],
  ];
  return `<article class="frame page record-page dataset-page">
    <nav class="breadcrumb" aria-label="Breadcrumb"><a href="${browsePath}">Directory</a><span aria-hidden="true">/</span><a href="${datasetsPath}">Datasets</a>${recordBack(datasetsPath)}</nav>
    <header class="record-head">
      <p class="record-kind">${datasetKind(d)}</p>
      <h1>${html(d.title)}</h1>
      <p class="lede">${html(datasetDescription(d))}</p>
      <p class="record-actions">${externalLink(d.url, `View on ${d.repository} ↗`, "button primary")}</p>
    </header>
    <div class="record-body">
      <section class="record-section get-data" aria-labelledby="get-title">
        <h2 id="get-title">How to get it</h2>
        <dl class="facts">${get.filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      </section>
      <div>
        <section class="record-section" aria-labelledby="connection-title">
          ${recordSectionHeading()}
          <p class="record-evidence">${regionalLabel(d)} ${html(!produced.length ? d.connection.replace(/^Produced by a paper with /, "Linked to a paper with ") : d.connection)} ${externalLink(d.source, "Regional source")}</p>
          <dl class="facts">
            ${places.length ? `<div><dt>${places.length === 1 ? "Institution" : "Institutions"}</dt><dd>${places.join(", ")}</dd></div>` : ""}
            ${counties.length ? `<div><dt>${counties.length === 1 ? "County" : "Counties"}</dt><dd>${counties.join(", ")}</dd></div>` : ""}
            <div><dt>Topic</dt><dd>${topicLink(d.topic)}</dd></div>
          </dl>
          ${recordDetails(d.checked, [])}
        </section>
        ${produced.length ? `<section class="record-section" aria-labelledby="papers-title"><h2 id="papers-title">${produced.length === 1 ? "Paper that produced it" : "Papers that produced it"}</h2><ul class="plain-list">${produced.map((paper) => `<li>${paperLink(paper)}</li>`).join("")}</ul></section>` : ""}
        ${linked.length ? `<section class="record-section" aria-labelledby="linked-papers-title"><h2 id="linked-papers-title">${linked.length === 1 ? "Linked paper" : "Linked papers"}</h2><p class="muted">These papers link to or use this data.</p><ul class="plain-list">${linked.map((paper) => `<li>${paperLink(paper)}</li>`).join("")}</ul></section>` : ""}
      </div>
    </div>
    ${renderUseGuidance(datasetUseGuidance(d))}
    ${catalog ? similarSection(similar, catalog) : ""}
    ${feedbackBlock(datasetPath(d.id), contactLink("Request removal by email", undefined, `Directory removal request for ${d.id}`), d.title)}
  </article>`;
}
/** "Data from this paper": the listed datasets whose papers include a publication. */
export function paperDatasets(items: Dataset[]) {
  if (!items.length) return "";
  return `<section class="record-section related" aria-labelledby="paper-data-title"><h2 id="paper-data-title">Data from this paper</h2><ul class="plain-list dataset-list">${items
    .map(
      (d) =>
        `<li><a href="${html(datasetPath(d.id))}">${html(d.title)}</a>${cardMeta(datasetKind(d), [`<span class="record-repository">${html(d.repository)} ${html(mainId(d))}</span>`, accessText(d.access)])}</li>`,
    )
    .join("")}</ul></section>`;
}
export function similarSection(items: Listing[], catalog: DirectoryCatalog, heading = "Similar research in the Delaware Valley") {
  if (!items.length) return "";
  return `<section class="related similar" aria-labelledby="similar-title"><div class="section-heading"><h2 id="similar-title">${html(heading)}</h2></div><p class="section-note">Regional listings that share this record’s subject words.</p>${renderListingCards(items, catalog)}</section>`;
}

// The original extended import could keep a clinician name as a facility.
// Only the revised loader marks records whose labels and FTS text were
// checked together. Before that, never use raw text as a fallback.
/** Select the same safe label as siteName for a json_each site aliased as s. */
export function publicSiteSql(row: string) {
  return `CASE WHEN json_extract(s.value,'$.kind')='person' THEN 'Site not named'
    WHEN json_extract(s.value,'$.kind')='placeholder' THEN 'Site name not published'
    WHEN json_extract(${row},'$.site_labels_version') IS 1
      THEN coalesce(nullif(json_extract(s.value,'$.display_name'),''),json_extract(s.value,'$.facility'),'Site not named')
    ELSE 'Site not named' END`;
}

export function siteName(site: ClinicalStudy["sites"][number], classified = false) {
  if (site.kind === "placeholder") return "Site name not published";
  if (site.kind === "person") return "Site not named";
  return site.display_name || (classified && site.facility) || "Site not named";
}

/** Keep raw facility evidence in storage. Lists, details and feeds share this projection. */
export function publicStudy(study: ClinicalStudy & { site_labels_version?: number }): ClinicalStudy {
  if (!study.sites?.length) return study;
  const { site_labels_version: _version, ...record } = study;
  return { ...record, sites: study.sites.map(site => {
    // Legacy display_name values could be copies of the raw registry text.
    const facility = _version === 1 ? siteName(site, true)
      : site.kind === "placeholder" ? "Site name not published" : "Site not named";
    const { city, state, county, zip, kind } = site;
    return { facility, display_name: facility, city, state, county, zip, ...(kind ? { kind } : {}), status: site.status || null };
  }) };
}
const sponsorClasses: Record<string, string> = {
  NIH: "NIH", FED: "Federal", OTHER_GOV: "Government", INDUSTRY: "Industry", NETWORK: "Network", INDIV: "Individual", OTHER: "Academic or other",
};
const sponsorText = (study: Pick<ClinicalStudy, "sponsor">) => study.sponsor?.name
  ? study.sponsor.name + (sponsorClasses[study.sponsor.class] ? ` · ${sponsorClasses[study.sponsor.class]}` : "") : "";
const enrollmentText = (study: Pick<ClinicalStudy, "enrollment">) => study.enrollment
  ? `${count(study.enrollment.count)}${study.enrollment.type ? " " + study.enrollment.type.toLowerCase() : ""}` : "";
const ageText = (age: StudyDetails["age"]) => {
  if (!age || (!age.min && !age.max)) return "";
  return age.min && age.max ? `${age.min} to ${age.max}` : age.min ? `${age.min} and older` : `Up to ${age.max}`;
};
const sexText = (sex: StudyDetails["sex"]) => ({ ALL: "All", FEMALE: "Female", MALE: "Male" } as Record<string, string>)[sex ?? ""] ?? "";
const studyDate = (value?: StudyDate | null) => value?.date
  ? partialDate(value.date) + (value.type ? ` (${value.type.toLowerCase()})` : "") : "";
/** Sites in the region against all sites and countries of the study. */
const siteTotals = (study: ClinicalStudy) => study.sites_total === undefined ? ""
  : `${count(study.sites.length)} of ${count(study.sites_total)} sites` +
    (study.countries_total ? ` · ${count(study.countries_total)} ${study.countries_total === 1 ? "country" : "countries"}` : "");
export function renderStudy(study: ClinicalStudy, refs: Institution[] = [], similar: Listing[] = [], catalog?: DirectoryCatalog) {
  const entity = (kind: string, key: string, name: string) =>
    `<a href="/discover/${kind}/${encodeURIComponent(key)}">${html(name)}</a>`;
  const places = study.institutions.map((id) => entity("institution", id, refs.find((ref) => ref.id === id)?.name ?? id));
  const counties = study.counties.map((c) => entity("county", facetSlug(c), c + " County"));
  const phases = study.phases.filter((phase) => phase !== "NA").map((phase) => registryLabel(phase).replace(/phase(?=[0-9])/i, "Phase "));
  const registry = [
    ["Overall registry status", html(registryLabel(study.status))],
    ["Registry updated", partialDate(study.last_updated) || "Not stated"],
    ["Registry ID", externalLink(study.source, study.id) || html(study.id)],
  ];
  const local = regionalRecruitment(study);
  const dated = [["Start", study.start], ["Primary completion", study.primary_completion], ["Completion", study.completion]] as const;
  const facts: [string, string][] = [
    ["Sponsor", html(sponsorText(study))],
    ["Collaborators", html((study.collaborators ?? []).map((c) => c.name).join("; "))],
    ["Enrollment", html(enrollmentText(study))],
    ["Phase", html(phases.join(" · "))],
    ["Conditions", html(study.conditions.join("; "))],
    ["Standard headings", html((study.conditions_mesh ?? []).join("; "))],
    ["Topic", study.topic ? html(study.topic) + (study.topic_assigned_by ? ` · assigned by rule` : "") : ""],
    ["Ages", html(ageText(study.age))],
    ["Sex", html(sexText(study.sex))],
    ["Healthy volunteers", study.healthy_volunteers == null ? "" : study.healthy_volunteers ? "Accepted" : "Not accepted"],
    ["Interventions", html((study.interventions ?? []).map((i) => `${i.name} (${registryLabel(i.type)})`).join("; "))],
    ["Primary outcomes", html((study.primary_outcomes ?? []).join("; "))],
    ["Design", html(Object.entries(study.design ?? {}).map(([k, v]) => `${registryLabel(k)}: ${registryLabel(v)}`).join(" · "))],
    ...dated.map(([label, value]): [string, string] => [label, studyDate(value)]),
    ["First posted", study.first_posted ? partialDate(study.first_posted) : ""],
    ["Why stopped", html(study.why_stopped ?? "")],
    ["Results posted", study.has_results === undefined ? "" : study.has_results ? "Yes" : "No"],
  ];
  const totals = siteTotals(study);
  return `<article class="frame page record-page study-page">
    <nav class="breadcrumb" aria-label="Breadcrumb"><a href="${browsePath}">Directory</a><span aria-hidden="true">/</span><a href="${browsePath}?kind=study">Clinical studies</a>${recordBack(browsePath + "?kind=study")}</nav>
    <header class="record-head">
      <p class="record-kind">${kindIcon("study", registryLabel(study.type))}</p>
      <h1>${html(study.title)}</h1>
      <dl class="study-registry">${registry.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}${study.stale_recruiting ? `<div><dt>Registry record</dt><dd class="study-stale">Recruiting, not updated in over a year</dd></div>` : ""}</dl>
      <h2 class="sites-heading" id="local-sites">Delaware Valley sites</h2>
      ${totals ? `<p class="study-totals"><strong>Sites here</strong> · ${html(totals)}</p>` : ""}
      ${local ? `<p>${html(local)}</p>` : ""}
      ${study.sites.length ? `<ul class="plain-list study-sites">${study.sites.map((site) => `<li>${html(siteName(site))}<span class="muted"> · ${html(site.city)}, ${html(site.state)} · ${html(site.county)} County · Site status ${site.status ? html(registryLabel(site.status)) : "unavailable"}</span></li>`).join("")}</ul>`
        : "<p>The registry lists no named sites in the region.</p>"}
      <p class="muted">The registry update covers the whole record. We have no separate site verification dates. Contact the study team to confirm current local availability.</p>
      <p class="record-actions">${externalLink(study.source, "View on ClinicalTrials.gov ↗", "button primary")}</p>
    </header>
    <div class="record-body">
      <section class="record-section" aria-labelledby="connection-title">
        ${recordSectionHeading()}
        <p class="record-evidence">${regionalLabel(study)} ${html(study.connection)}</p>
        <dl class="facts">
          ${places.length ? `<div><dt>${places.length === 1 ? "Institution" : "Institutions"}</dt><dd>${places.join(", ")}</dd></div>` : ""}
          ${counties.length ? `<div><dt>${counties.length === 1 ? "County" : "Counties"}</dt><dd>${counties.join(", ")}</dd></div>` : ""}
        </dl>
      </section>
      <section class="record-section" aria-labelledby="record-title">
        <h2 id="record-title">Registry record</h2>
        <dl class="facts">${facts.filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
        ${recordDetails(study.checked, [])}
      </section>
    </div>
    ${catalog ? similarSection(similar, catalog) : ""}
    ${feedbackBlock(studyPath(study.id), contactLink("Request removal by email", undefined, `Directory removal request for ${study.id}`), study.title)}
  </article>`;
}
/** Listing cards. With `words`, the words searched for are marked in each title. */
export function renderListingCards(items: Listing[], catalog: DirectoryCatalog, words?: string[], commons?: ReadonlySet<string>, options?: CardOptions) {
  return `<ol class="records" data-view="full">${items.map((item) => card(item, catalog, words, commons?.has(item.record.id), options)).join("")}</ol>`;
}

/** One bounded lookup per page of regional results. Match the detail page's rules
 * for sites and measures, keeping the publisher listing if Commons is unavailable. */
export async function regionalShortcuts(db: CommonsDb, items: Listing[]) {
  const ids = items.flatMap(({ kind, record }) => kind === "regional-data" && commonsDatasets[record.id] ? [record.id] : []);
  if (!ids.length) return undefined;
  try {
    const { results } = await db.prepare(`SELECT d.id,d.kind FROM datasets d WHERE d.id IN (SELECT value FROM json_each(?))
      AND ((d.kind='places' AND d.row_count>0) OR
        (d.kind='observations' AND EXISTS(SELECT 1 FROM measures WHERE dataset_id=d.id)))`)
      .bind(JSON.stringify(ids)).all<{ id: string; kind: string }>();
    return new Set(results.filter((r) => commonsDatasets[r.id] === r.kind).map((r) => r.id));
  } catch {
    return undefined;
  }
}

const activityLabels = { activity: "Source activity", updated: "Updated records" };
function activityMode(params: URLSearchParams) {
  const mode = params.get("mode");
  return mode === "updated" ? mode : "activity";
}

/** RSS follows additions within the selected subject, beyond one calendar window. */
export function activityFeed(params: URLSearchParams) {
  const scoped = new URLSearchParams(params);
  for (const key of ["mode", "date_from", "date_to", "added_from", "added_to"]) scoped.delete(key);
  return feedUrl(scoped);
}

export function activityHeader(params: URLSearchParams, feed: string) {
  const selected = activityMode(params);
  const navigation = new URLSearchParams(params);
  navigation.delete("page");
  const tabs = Object.entries(activityLabels).map(([mode, label]) => {
    if (mode === "activity") navigation.delete("mode");
    else navigation.set("mode", mode);
    const href = newPath + (navigation.size ? "?" + navigation : "");
    return `<a href="${html(href)}"${mode === selected ? ' aria-current="page"' : ""}>${label}</a>`;
  }).join("");
  const from = dateBound(params.get("date_from")), to = dateBound(params.get("date_to"));
  navigation.delete("date_from");
  navigation.delete("date_to");
  if (selected === "activity") navigation.delete("mode");
  else navigation.set("mode", selected);
  const clear = newPath + (navigation.size ? "?" + navigation : "");
  const range = from && to ? `${partialDate(from)} – ${partialDate(to)}` : from ? "From " + partialDate(from) : "Through " + partialDate(to);
  const explanation = selected === "updated" ? "Code pushes, study updates and regional data updates with a source date later than the original date."
    : "Dates come from publications, code pushes, study registries and data releases or updates. Versions can appear separately.";
  return `<header class="entity-head activity-head"><h1>What’s new</h1>
    <div class="activity-tools"><nav aria-label="View by date">${tabs}</nav>
      <a class="activity-feed" href="${html(feed)}">${icon("feed")} RSS for additions</a>
    </div>
    <p class="activity-explanation">${explanation}</p>
    ${from || to ? `<p class="activity-range">${range} <a href="${html(clear)}">Clear dates</a></p>` : ""}
  </header>`;
}

/** A year or month from a chart is a complete bound. A date input accepts only days. */
function researchDates(params: URLSearchParams, path: string, daily: boolean, software: boolean) {
  const inputs: string[] = [], chips: string[] = [];
  if (daily && activityMode(params) === "updated") inputs.push('<input type="hidden" name="mode" value="updated">');
  const since = dateBound(params.get("date_from"));
  const useDateInput = software && (!since || since.length === 10);
  for (const key of ["date", "added"]) {
    const from = dateBound(params.get(key + "_from")), to = dateBound(params.get(key + "_to"));
    if (!from && !to) continue;
    if (from && !(key === "date" && useDateInput)) inputs.push(`<input type="hidden" name="${key}_from" value="${from}">`);
    if (to) inputs.push(`<input type="hidden" name="${key}_to" value="${to}">`);
    // What's New already shows its source dates with a clear link above the form.
    if (daily && key === "date") continue;
    const kind = params.get("kind") || (path === datasetsPath ? "__datasets" : null);
    const label = key === "added" ? "Added to directory" : dateOrders(kind)[0][1];
    const range = from && to ? from === to ? partialDateText(from) : `${partialDateText(from)} – ${partialDateText(to)}`
      : from ? "from " + partialDateText(from) : "through " + partialDateText(to);
    const reset = new URLSearchParams(params);
    for (const field of ["page", key + "_from", key + "_to"]) reset.delete(field);
    const href = path + (reset.size ? "?" + reset : "");
    chips.push(`<a class="filter-chip" aria-label="Remove ${label.toLowerCase()} filter, ${html(range)}" href="${html(href)}">${label} · ${html(range)} <span aria-hidden="true">×</span></a>`);
  }
  return { inputs: inputs.join(""), chips, useDateInput, since };
}

export function feedUrl(params: URLSearchParams) {
  const filters = new URLSearchParams(params);
  for (const key of ["page", "view", "sort"]) filters.delete(key);
  return feedPath + (filters.size ? "?" + filters : "");
}

/** Plain counts by kind, publications first, for headings, descriptions and the results bar. */
export function kindCounts(counts: Results["counts"], withVersions = false) {
  return [...counts]
    .filter((r) => r.n)
    .sort((a, b) => (a.kind === "publication" ? -1 : b.kind === "publication" ? 1 : 0))
    .map(
      (r) =>
        count(r.works) +
        " " +
        (r.kind === "regional-data" ? (r.works === 1 ? "regional data record" : "regional data records")
          : (r.works === 1 ? templates[r.kind].name : templates[r.kind].plural).toLowerCase()) +
        (withVersions && r.n > r.works ? ` (${count(r.n)} records including versions)` : ""),
    )
    .reduce((text, part, i, parts) => text + (i === 0 ? "" : i === parts.length - 1 ? " and " : ", ") + part, "");
}

/** Page links. `totalPages` undefined means the total is not counted and `next` says whether a page follows. */
export function pageLinks(path: string, params: URLSearchParams, page: number, totalPages?: number, next = false, cursors?: { first: string; last: string }) {
  if (totalPages === undefined ? page < 2 && !next : totalPages < 2) return "";
  const link = (n: number, label: string, rel?: string) => {
    const target = new URLSearchParams(params);
    if (n > 1) target.set("page", String(n));
    else target.delete("page");
    target.sort(); // Match canonical key order, preserving repeated values and their order.
    // The neighbouring pages and the last one are read from a cursor, not counted off from the start.
    if (cursors && n === page + 1) target.set("after", cursors.last);
    else if (cursors && n === page - 1 && n > 1) target.set("before", cursors.first);
    else if (cursors && n === totalPages && n > page + 1) target.set("before", "end");
    return `<a href="${html(path + (target.size ? "?" + target : ""))}"${rel ? ` rel="${rel}"` : ""}>${label}</a>`;
  };
  const last = totalPages ?? page + (next ? 1 : 0);
  const shown = [...new Set([1, page - 1, page, page + 1, ...(totalPages === undefined ? [] : [totalPages])])]
    .filter((n) => n >= 1 && n <= last)
    .sort((a, b) => a - b);
  return `<nav class="pagination" aria-label="Results pages"><div class="page-links">
    ${page > 1 ? link(page - 1, "Previous", "prev") : ""}
    ${shown
      .map(
        (n, i) =>
          (i && n > shown[i - 1] + 1 ? '<span aria-hidden="true">…</span>' : "") +
          (n === page ? `<span class="current-page" aria-current="page">${count(n)}</span>` : link(n, count(n))),
      )
      .join("")}
    ${page < last ? link(page + 1, "Next", "next") : ""}
  </div></nav>`;
}

export type ResearchPage = {
  selectedInstitutions?: ReadonlySet<string>;
  header: string;
  path: string;
  params: URLSearchParams;
  data: Results;
  catalog: DirectoryCatalog;
  options: Options;
  enabled: boolean;
  studiesAvailable?: boolean;
  datasetsAvailable?: boolean;
  regionalDataAvailable?: boolean;
  publicationsAvailable?: boolean;
  commons?: ReadonlySet<string>;
  software?: { projects: DirectoryProject[]; refs: Institution[] };
  scope?: string;
  /** What's new: each listing's activity day, in order, and whether another page follows. Nothing is counted. */
  byDate?: { days: string[]; next: boolean };
  /** A strip above the listings: who works on the subject searched for. */
  aside?: string;
  /** How many of the listings shown carry each filter value. A filter in use shows none. */
  counts?: FilterCounts;
  /** An entity page's tallies, collapsed under one line above the search. */
  index?: { label: string; body: string };
  /** Replaces the kind, institution, topic and county filters (the datasets page). */
  facets?: { name: string; label: string; all: string; choices: [string, string][] }[];
  /** The order choices when the default set does not fit. The first is the default. */
  orders?: [string, string][];
  feed?: string;
};

function emptyResearch(params: URLSearchParams, path: string, options: Options, clear: string) {
  const q = params.get("q") || "";
  const filtered = [...params].some(([key, value]) => !!value && !["q", "sort", "page"].includes(key));
  const county = counties.find((c) => params.getAll("county").some((name) => facetSlug(name) === facetSlug(c.name)) ||
    new RegExp(`\\b${c.name}\\b`, "i").test(q));
  const school = options.institution.get(params.get("institution") ?? "");
  const profile = county ? [`/discover/county/${facetSlug(county.name)}`, county.name + " County"]
    : school ? [`/discover/institution/${encodeURIComponent(params.get("institution")!)}`, school] : undefined;
  const examples = path === datasetsPath ? ["health", "imaging"] : ["diabetes", "asthma"];
  return `<div class="empty-result"><h2>No matching listings</h2>
    <p>${filtered ? `<a href="${html(clear)}">Clear filters</a> or ` : ""}<a href="#directory-search">Edit search</a></p>
    <p>Try ${examples.map((term) => `<a href="${path === datasetsPath ? datasetsPath : browsePath}?q=${term}">${term}</a>`).join(" or ")}.</p>
    ${profile ? `<p><a href="${html(profile[0])}" target="_blank" rel="noopener">Open the ${html(profile[1])} profile<span class="sr-only"> in a new tab</span> ${icon("arrow")}</a></p>` : ""}
  </div>`;
}

/** The dedicated software explorer uses names, its own date filter and different sort keys. */
function projectExplorer(params: URLSearchParams, options: Options, software: NonNullable<ResearchPage["software"]>) {
  const next = new URLSearchParams({ tools: "project" });
  for (const field of fields) {
    for (const value of params.getAll(field).filter(Boolean)) {
      const ref = field === "institution" ? institutionFor(software.refs, value) : undefined;
      if (ref) {
        // A repository can list an alias, e.g. “GSK AI” in the “GSK” directory scope.
        const names = new Set([ref.name, ...ref.aliases].map(facetSlug));
        const matches = new Set(software.projects.flatMap(({ institution }) => institution && names.has(facetSlug(institution)) ? [institution] : []));
        for (const name of matches.size ? matches : [ref.name]) next.append(field, name);
      } else next.append(field, options[field].get(facetSlug(value)) ?? value);
    }
  }
  for (const key of ["q", ...recordFieldsByKind.project, "label", "paper"]) {
    const value = params.get(key)?.trim();
    if (value) next.set(key, value);
  }
  const since = dateBound(params.get("date_from")), through = dateBound(params.get("date_to"));
  const wholeYear = since.length === 4 && since === through;
  if (wholeYear) next.set("year", since);
  else if (since) next.set("since", since.padEnd(10, "-01"));
  const sort = params.get("sort") || (params.get("q") ? "relevance" : "activity");
  next.set("sort", sort === "original" ? "created" : sort === "activity" ? "updated" : sort);
  const omitted = [through && !wholeYear && "end date", (dateBound(params.get("added_from")) || dateBound(params.get("added_to"))) && "date added"].filter(Boolean);
  return `<a class="filter-more" href="${html(browsePath + "?" + next)}">More software filters${omitted.length ? " (without " + omitted.join(" or ") + ")" : ""} ${icon("arrow")}</a>`;
}

export function renderResearch({ header, path, params, data, catalog, options, selectedInstitutions, enabled, studiesAvailable, datasetsAvailable, regionalDataAvailable, publicationsAvailable = true, commons, software, scope = "", byDate, aside, counts, index, facets, orders, feed }: ResearchPage) {
  // Filters in use take the accent, and their number shows on the phone's Filters line.
  let active = 0;
  // The words searched for, marked in each title.
  const words = params.get("q")?.slice(0, 200).match(/[\p{L}\p{N}]+/gu) ?? undefined;
  /** With `tally`, each choice shows how many of the listings shown it would keep, and a choice that would keep none is left out. */
  function select(name: string, label: string, choices: [string, string][], all = "All", tally?: Map<string, number>) {
    const selected = params.get(name)?.trim() ?? "";
    // Exact record values retain punctuation, including C++ and GitHub account names.
    const exact = Object.values(recordFieldsByKind).some((keys) => keys.some((key) => key === name));
    const chosen = exact ? choices.find(([v]) => v.toLowerCase() === selected.toLowerCase())
      : choices.find(([v]) => v === selected) ?? choices.find(([v]) => v === facetSlug(selected));
    if (chosen) active++;
    // A filter in use offers every choice: picking another replaces it, so counts within it would mislead.
    const counted = chosen || !tally?.size ? undefined : tally;
    return `<label${chosen ? ' class="is-set"' : ""}><span class="sr-only">${label}</span><select form="research-form" name="${name}"><option value="">${all}</option>${choices
      .filter(([v]) => !counted || counted.get(v))
      .map(
        ([v, n]) =>
          `<option value="${html(v)}"${v === chosen?.[0] ? " selected" : ""}>${html(n)}${counted ? ` (${count(counted.get(v)!)})` : ""}</option>`,
      )
      .join("")}</select></label>`;
  }
  const names = { institution: ["Institution", "All institutions"], topic: ["Topic", "All topics"], county: ["County", "All counties"] };
  const totalPages = Math.ceil(data.total / 24);
  const first = (data.page - 1) * 24 + 1;
  const cleared = params.get("q") ? `${path}?q=${encodeURIComponent(params.get("q")!)}` : path;
  let list = "";
  if (!data.items.length) {
    list = emptyResearch(params, path, options, cleared);
  } else if (byDate) {
    const days: [string, Listing[]][] = [];
    data.items.forEach((item, i) => {
      const day = byDate.days[i] ?? "";
      if (days.at(-1)?.[0] === day) days.at(-1)![1].push(item);
      else days.push([day, [item]]);
    });
    list = days
      .map(([day, items]) => `<section class="day-group"><h2>${timestamp(day) || "Date not recorded"}</h2>${renderListingCards(items, catalog, words, commons, { selectedInstitutions })}</section>`)
      .join("");
  } else {
    const projectDate = params.get("kind") === "project" ? (params.get("sort") === "original" ? "original" : "activity") : undefined;
    const localSites = params.get("kind") === "study" ? params : undefined;
    list = `<h2 class="sr-only">Listings</h2>${renderListingCards(data.items, catalog, words, commons, { projectDate, localSites, selectedInstitutions })}`;
  }
  const kinds: ListingKind[] = [...(publicationsAvailable ? ["publication" as const] : []), "project", ...(studiesAvailable ? ["study" as const] : []), ...(datasetsAvailable ? ["dataset" as const] : []), ...(regionalDataAvailable ? ["regional-data" as const] : [])];
  const filters = (
    facets
      ? facets.filter((f) => f.choices.length).map((f) => select(f.name, f.label, f.choices, f.all))
      : [
          enabled
            ? select("kind", "Kind", kinds.map((kind) => [kind, templates[kind].plural]), kinds.length > 2 ? "All kinds" : "Publications and software",
                byDate || data.more ? undefined : new Map(data.counts.map((row) => [row.kind, row.works])))
            : "",
          ...fields
            .filter((f) => f !== scope)
            .map((f) =>
              select(
                f,
                names[f][0],
                f === "institution"
                  ? groupedInstitutions([...options[f]])
                  : [...options[f]].filter(([, n]) => f !== "topic" || healthTopic(n)).sort((a, b) => a[1].localeCompare(b[1])),
                names[f][1],
                counts?.[f],
              ),
            ),
        ]
  ).filter(Boolean);
  // The order sits with the count it arranges. What's new has one order.
  const order =
    !byDate && enabled
      ? `<label class="order-control"><span class="sr-only">Order</span><select form="research-form" name="sort">${[
          ...(params.get("q") ? [["relevance", "Relevance"]] : []),
          ...(orders ?? [...dateOrders(params.get("kind")), ["name", "Title A–Z"]]),
        ]
          .map(([v, n]) => `<option value="${v}"${params.get("sort") === v ? " selected" : ""}>${n}</option>`)
          .join("")}</select></label>`
      : "";
  // Each figure narrows the listings to its kind.
  const narrowed = params.get("kind") ?? "";
  const current = kinds.find((kind) => narrowed === kind);
  // The projects-only fallback does not query the mixed directory's date columns.
  // Keep the scope in the query and RSS feed. The HTML path already carries
  // it, so Previous from page two can reopen the profile without a filter.
  const linkParams = scope ? new URLSearchParams(params) : params;
  if (scope) linkParams.delete(scope);
  const dates = enabled ? researchDates(linkParams, path, !!byDate, !!software) : { inputs: "", chips: [], useDateInput: false, since: "" };
  active += dates.chips.length;
  const intent = [...dates.chips];
  if (current && path === browsePath && words?.length) {
    const broader = new URLSearchParams(params);
    for (const key of ["kind", "page", "status", "site", "local_recruiting", "language", "license", "owner", "paper", "type"]) broader.delete(key);
    if (current === "project" && !dateBound(params.get("date_to"))) broader.delete("date_from");
    const name = current === "study" ? "Studies" : templates[current].plural;
    intent.unshift(`<a class="filter-chip" aria-label="Remove ${name} filter" href="${html(path + "?" + broader)}">${name} <span aria-hidden="true">×</span></a>`);
    intent.push(`<a href="${html(cleared)}">Search all research</a>`);
  }
  let priority = "";
  if (current === "study" && !byDate) {
    const localOnly = params.get("local_recruiting") === "1";
    const separateSites = params.getAll("institution").some(Boolean) && (localOnly || params.get("site")?.trim() || params.getAll("county").some(Boolean));
    const statuses = ["RECRUITING", "NOT_YET_RECRUITING", "ACTIVE_NOT_RECRUITING", "ENROLLING_BY_INVITATION",
      "COMPLETED", "SUSPENDED", "TERMINATED", "WITHDRAWN", "AVAILABLE", "NO_LONGER_AVAILABLE",
      "TEMPORARILY_NOT_AVAILABLE", "APPROVED_FOR_MARKETING", "WITHHELD", "UNKNOWN"];
    priority = `<div class="study-filters">
      <div class="filter-controls">
        ${select("local_recruiting", "Local recruiting status", [["1", "Recruiting near me"]], "Any local site status")}
        ${select("status", "Registry status", statuses.map((s) => [s, registryLabel(s)]), "Any study status")}
        <label class="site-filter"><span class="sr-only">Local site, city or ZIP code</span>
          <input form="research-form" type="search" name="site" placeholder="Local site, city or ZIP" maxlength="120" value="${html(params.get("site") ?? "")}"></label>
        <button class="button secondary" type="submit" form="research-form">Apply</button>
      </div>
      <p class="group-scope">${separateSites ? "The location may match a different site in the same study. " : ""}${localOnly ? "Enter a city or ZIP, or choose a county. Only matching Delaware Valley sites marked recruiting are included. Confirm availability with the study team." : "Registry status covers the whole study. Recruitment can vary by site."}</p>
    </div>`;
  }
  if (current === "publication" && !byDate) {
    const kindsOfPaper = Object.entries(typeNames).filter(([type]) => type !== "other").map(([type, name]): [string, string] => [type, name]);
    filters.push(select("type", "Paper type", kindsOfPaper, "All paper types"));
  }
  if (software) {
    const read = { language: (p: DirectoryProject) => p.language, license: (p: DirectoryProject) => p.license, owner: githubAccount };
    const choices = (key: keyof typeof read) => {
      const values = new Map<string, string>();
      for (const project of software.projects) {
        const value = read[key](project);
        if (value) values.set(value.toLowerCase(), value);
      }
      return [...values.values()].sort((a, b) => a.localeCompare(b)).map((v): [string, string] => [v, v]);
    };
    filters.push(
      select("language", "Language", choices("language"), "All languages"),
      select("license", "License", choices("license"), "All licenses"),
      select("owner", "GitHub account", choices("owner"), "All GitHub accounts"),
      select("paper", "Papers", [["1", "With a linked paper"]], "Paper optional"),
    );
    if (dates.useDateInput) filters.push(`<label class="activity-filter${dates.since ? " is-set" : ""}">Pushed since <input form="research-form" type="date" name="date_from" value="${dates.since}"></label>`);
  }
  const versions = data.counts.reduce((sum, row) => sum + row.n - row.works, 0);
  const ledger = byDate
    ? ""
    : kindLedger(
        data.counts.map((row) => {
          const next = new URLSearchParams(linkParams);
          next.delete("page");
          next.set("kind", row.kind);
          return { kind: row.kind, n: row.works, current: narrowed === row.kind, href: path + "?" + next };
        }),
      );
  // The page links show the extent; past the first page the range says where this one starts.
  const range = data.more ? `More than ${count(data.total)}` : !byDate && data.page > 1 ? `${count(first)}–${count(first + data.items.length - 1)}` : "";
  const feedLink = `<a class="feed-link" href="${html(feed ?? feedUrl(params))}" title="RSS feed of additions to this list">${icon("feed")}<span class="sr-only">RSS feed of additions</span></a>`;
  return `<div class="frame page research-page">${header}
    ${index ? `<details class="entity-about"><summary>${html(index.label)}</summary><div class="about-body">${index.body}</div></details>` : ""}
    <form id="research-form" class="research-search" action="${html(path)}" method="get" role="search">
      ${dates.inputs}
      ${searchInput(params.get("q") ?? "", path === datasetsPath ? "Find a dataset" : current === "project" ? "Search software" : current ? "Search " + templates[current].plural.toLowerCase() : "Search the directory")}
    </form>
    ${intent.length ? `<p class="research-intent">${intent.join(" ")}</p>` : ""}
    ${priority}
    ${filters.length ? `<details class="filter-row${software ? " software-filters" : ""}" id="research-filters">
      <summary>Filters${active ? `<span class="filter-count"> · ${count(active)} in use</span>` : ""}</summary>
      <div class="filter-controls">
        ${filters.join("")}
        <button class="button secondary filter-submit" type="submit" form="research-form">Apply</button>
        ${active ? `<a class="filter-clear" href="${html(cleared)}">Clear</a>` : ""}
        ${software ? projectExplorer(params, options, software) : ""}
      </div>
    </details>` : ""}
    ${aside ?? ""}
    ${current === "study" && path === "/discover/works" && !byDate && studiesAvailable && data.page === 1 && data.total && params.size === 1 ?
      `<section aria-label="Clinical study comparisons"><div class="drawing" data-drawing="studies" id="studies" data-from="/api/directory/drawings/studies">
        <h2>Where is a site listed as recruiting?</h2>
        <p>Study-wide status can differ from local status. Compare <a href="/discover/works?kind=study&amp;status=RECRUITING">recruiting studies</a>
        with <a href="/discover/works?kind=study&amp;local_recruiting=1">studies with a recruiting local site</a>.</p>
      </div></section>` : ""}
    <section class="research-results" aria-label="Listings">
      ${byDate ? "" : `<div class="results-bar">
        ${ledger}
        <p class="results-meta">${range ? `<span>${range}</span>` : ""}${versions > 0 ? `<span title="A preprint and its journal version count once">${count(data.total)} records with versions</span>` : ""}${order}${feedLink}</p>
      </div>`}
      ${list}
      ${byDate ? pageLinks(path, linkParams, data.page, undefined, byDate.next) : pageLinks(path, linkParams, data.page, totalPages, false, data.cursors)}
    </section>
  </div>`;
}

const identifierLinks: [keyof Publication, string, (v: string) => string][] = [
  ["doi", "DOI", (v) => "https://doi.org/" + v.split("/").map(encodeURIComponent).join("/")],
  ["pmid", "PubMed ID", (v) => "https://pubmed.ncbi.nlm.nih.gov/" + encodeURIComponent(v) + "/"],
  ["pmcid", "PubMed Central ID", (v) => "https://europepmc.org/article/PMC/" + encodeURIComponent(v)],
  ["arxiv", "arXiv ID", (v) => "https://arxiv.org/abs/" + encodeURIComponent(v)],
];

/** Every MeSH heading, the paper's main subjects first and marked. */
function headings(p: Publication) {
  const major = new Set(p.major_terms ?? []);
  const rest = p.terms.filter((t) => !major.has(t));
  const main = p.terms.filter((t) => major.has(t)).map((t) => `<strong>${html(t)}</strong>`);
  return [...main, ...rest.map((t) => html(t))].join("; ") + (main.length && rest.length ? ' <span class="muted">Main subjects in bold</span>' : "");
}

/** A list that opens on demand past eight names. */
function folded(names: string[]) {
  const text = (list: string[]) => list.map((n) => html(n)).join("; ");
  return names.length <= 10 ? text(names) : `${text(names.slice(0, 8))}<details class="more-names"><summary>${names.length - 8} more</summary>${text(names.slice(8))}</details>`;
}

const noticeNames: Record<string, string> = {
  correction: "Correction", addendum: "Addendum", "expression of concern": "Expression of concern",
  retraction: "Retraction notice", removal: "Removed by the publisher", withdrawal: "Withdrawn by the publisher",
};

function noticeLinks(p: Publication) {
  const links = (p.notices ?? []).map((n) => externalLink(n.url, noticeNames[n.type] ?? n.type)).filter(Boolean);
  return links.length ? `<p class="paper-notices">${links.join(" · ")}</p>` : "";
}

function authorsByInstitution(p: Publication, refs: Institution[]) {
  const groups = new Map<string, string[]>();
  for (const author of p.authors) for (const id of author.institutions ?? []) groups.set(id, [...(groups.get(id) ?? []), author.name]);
  if (!groups.size) return "";
  const rows = [...groups].map(([id, people]) => [refs.find((ref) => ref.id === id)?.name ?? id, people] as const)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "en"));
  return `<details class="paper-authors"><summary>Authors by institution</summary><dl class="facts">${rows
    .map(([name, people]) => `<div><dt>${html(name)}</dt><dd>${html(people.join(", "))}</dd></div>`).join("")}</dl></details>`;
}

function linkedPapers(heading: string, papers: LinkedPaper[], total: number) {
  if (!papers.length) return "";
  const item = (paper: LinkedPaper) => `<li><a href="${html(pubPath(paper.id))}">${html(displayTitle(paper))}</a></li>`;
  const rest = papers.slice(5);
  return `<section class="record-section related"><h2>${html(heading)} <span class="muted">${count(total)}</span></h2>
    <ul class="plain-list">${papers.slice(0, 5).map(item).join("")}</ul>
    ${rest.length ? `<details><summary>${total > papers.length ? `Next ${count(rest.length)}, newest first` : `${count(rest.length)} more`}</summary><ul class="plain-list">${rest.map(item).join("")}</ul></details>` : ""}</section>`;
}

export function renderPublication(
  p: Publication,
  refs: Institution[],
  related: Listing[],
  more: { heading: string; href: string } | undefined,
  catalog: DirectoryCatalog,
  linkedCode: Listing[] = [],
  similar: Listing[] = [],
  datasets: Dataset[] = [],
) {
  const entity = (kind: string, key: string, name: string) =>
    `<a href="/discover/${kind}/${encodeURIComponent(key)}">${html(name)}</a>`;
  const places = p.institutions.map((id) =>
    entity("institution", id, refs.find((ref) => ref.id === id)?.name ?? id),
  );
  const counties = p.counties.map((c) => entity("county", facetSlug(c), c + " County"));
  const total = Math.max(p.author_count, p.authors.length);
  const names = p.authors.map(a => a.name);
  // A long byline opens on demand; the citation names its first authors.
  const long = names.length > 30;
  const authors = (long ? names.slice(0, 10) : names).join(", ");
  const citation = citationText([
    authors && (long || total > p.authors.length) ? authors + ", et al." : authors,
    displayTitle(p) + (p.retracted ? " [retracted]" : ""),
    p.venue, partialDateText(p.published),
  ], p.doi ? "https://doi.org/" + p.doi : p.url);
  const facts: [string, string][] = [
    ["Topic", topicLink(p.topic)],
    ["Subject headings", p.terms.length ? headings(p)
      : p.indexing === "awaiting" ? "Not assigned by PubMed yet" : p.indexing ? "PubMed assigns none to this paper" : ""],
    ["Author keywords", (p.keywords ?? []).map((t) => html(t)).join("; ")],
    ["Funders", folded(p.funders ?? [])],
    ["Cited by", p.citations ? `${count(p.citations.count)} ${p.citations.count === 1 ? "work" : "works"} in ${html(p.citations.source)}, ${dateText(p.citations.checked)}` : ""],
    ...identifierLinks.map(([key, label, url]): [string, string] => {
      const value = p[key];
      return [label, typeof value === "string" && value ? externalLink(url(value), value) || html(value) : ""];
    }),
    ["Open access", p.open_access?.url ? externalLink(p.open_access.url, p.open_access.status ? `Yes, ${p.open_access.status}` : "Yes") : ""],
  ];
  return `<article class="frame page record-page publication-page">
    <nav class="breadcrumb" aria-label="Breadcrumb"><a href="${browsePath}">Directory</a>${healthTopic(p.topic) ? `<span aria-hidden="true">/</span>${topicLink(p.topic)}` : ""}${recordBack(browsePath + "?kind=publication")}</nav>
    <header class="record-head">
      <p class="record-kind">${kindIcon("publication", publicationType(p.type))}${p.venue ? `<span>${html(p.venue)}</span>` : ""}${partialDate(p.published) ? `<span>Published ${partialDate(p.published)}</span>` : ""}</p>
      <h1>${html(displayTitle(p))}</h1>
      ${p.retracted ? '<p class="retracted-notice"><strong>Retracted publication.</strong> The source record marks this paper as retracted.</p>' : ""}
      ${noticeLinks(p)}
      ${long ? `<details class="byline"><summary>${html(authors)} and ${count(total - 10)} more</summary>${html(names.join(", "))}</details>` : `<p class="byline">${html(authors)}</p>`}
      ${total > p.authors.length ? `<p class="muted">${count(p.authors.length)} of ${count(total)} authors shown in byline order.</p>` : ""}
      <p class="record-actions">${externalLink(p.url, "Read the publication ↗", "button primary")} ${copyRecordText(citation)} ${externalLink(p.open_access?.url, "Open access copy ↗", "button secondary")}</p>
    </header>
    <div class="record-body">
      <section class="record-section" aria-labelledby="connection-title">
        ${recordSectionHeading()}
        <p class="record-evidence">${evidence(p)}</p>
        <dl class="facts">
          ${places.length ? `<div><dt>${places.length === 1 ? "Institution" : "Institutions"}</dt><dd>${places.join(", ")}</dd></div>` : ""}
          ${counties.length ? `<div><dt>${counties.length === 1 ? "County" : "Counties"}</dt><dd>${counties.join(", ")}</dd></div>` : ""}
        </dl>
        ${authorsByInstitution(p, refs)}
      </section>
      <section class="record-section" aria-labelledby="record-title">
        <h2 id="record-title">Publication record</h2>
        <dl class="facts">${facts
          .filter(([, v]) => v)
          .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`)
          .join("")}</dl>
        ${recordDetails(p.checked, [])}
      </section>
    </div>
    ${related.length ? `<section class="record-section related"><h2>Connected research</h2><ul class="plain-list">${related.map((i) => `<li><span class="muted">${i.kind === "project" ? "Software" : "Publication version"}</span> <a href="${html(listingPath(i))}">${html(listingTitle(i))}</a></li>`).join("")}</ul></section>` : ""}
    ${linkedCode.length ? `<section class="record-section related" aria-labelledby="linked-code-title"><h2 id="linked-code-title">Code linked from this paper</h2><p class="muted">Directory projects whose repository this paper’s full text links to, as a citation, use or release.</p><ul class="plain-list">${linkedCode.map((i) => `<li><a href="${html(listingPath(i))}">${html(listingTitle(i))}</a></li>`).join("")}</ul></section>` : ""}
    ${paperDatasets(datasets)}
    ${linkedPapers("References in the directory", p.cites ?? [], p.cites?.length ?? 0)}
    ${linkedPapers("Cited in the directory by", p.cited_here?.papers ?? [], p.cited_here?.count ?? 0)}
    ${similarSection(similar, catalog)}
    ${more ? `<p class="related"><a href="${html(more.href)}">${html(more.heading)}</a></p>` : ""}
    ${feedbackBlock(pubPath(p.id), contactLink("Request removal by email", undefined, `Directory removal request for ${p.id}`), displayTitle(p))}
  </article>`;
}
export function rss(
  origin: string,
  params: URLSearchParams,
  data: { items: Listing[]; page: number; hasMore: boolean },
  options: Options,
) {
  const scope = fields.flatMap((field) =>
    params
      .getAll(field)
      .filter(Boolean)
      .map((v) => options[field].get(facetSlug(v)) ?? v),
  );
  if (params.get("kind")) scope.push(params.get("kind")!);
  if (params.get("q")) scope.push(params.get("q")!);
  const self = new URL(feedUrl(params), origin);
  if (data.page > 1) self.searchParams.set("page", String(data.page));
  const next = new URL(self);
  next.searchParams.set("page", String(data.page + 1));
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><atom:link rel="self" type="application/rss+xml" href="${html(self.href)}"/>${data.hasMore ? `<atom:link rel="next" type="application/rss+xml" href="${html(next.href)}"/>` : ""}<title>The Valley Desk · Research additions${scope.length ? " · " + html(scope.join(" · ")) : ""}</title><link>${html(origin + newPath + "?" + params)}</link><description>Listings ordered by date added to the directory.</description>${data.items
    .map((i) => {
      const link = html(origin + listingPath(i));
      const day = i.record.added;
      return `<item><title>${html(listingTitle(i))}</title><link>${link}</link><guid>${link}</guid><category>${i.kind}</category><description>${html(i.kind === "regional-data" ? i.record.summary : i.record.connection ?? "")}</description>${day ? `<pubDate>${new Date(day + "T00:00:00Z").toUTCString()}</pubDate>` : ""}</item>`;
    })
    .join("")}</channel></rss>`;
}
