import { DirectoryQueryError, DirectoryReads } from "./public-directory-reads";
import { pageName } from "./public-directory-timings";
import { regionalDataLlms, regionalDataSchema } from "./regional-data-surfaces";
import type { CommonsDb } from "../data/commons";
import { studiesDrawing, studiesRoute } from "../data/drawing-studies";
import { journalData, journalCsv, journalFormat, journalsPath, journalsRoute, renderJournals } from "../data/drawing-journals";
import { papersDrawing, papersRoute } from "../data/drawing-papers";
import { regionalDataApi, regionalDataPath, regionalDataId, regionalListing, type RegionalData } from "./regional-data-contract";
import { regionalDataRecord, regionalDataRecords, regionalDataSnapshot } from "./regional-data-read";
import { decodedPublicPath } from "../lib/editorial-retirement";
import { directoryApiCors, directoryPreflight } from "./public-directory-openapi";
import { html } from "./public-directory-ui";
import { impactPath, supportOpen, supportPath } from "./public-support-data";
import {
  activityFeed,
  activityHeader,
  newPath,
  feedPath,
  publicationsApi,
  pubPath,
  studiesApi,
  studyPath,
  studyId,
  studyWithDetails,
  studyListing,
  datasetsApi,
  dataCommonsPath,
  datasetsPath,
  datasetPath,
  datasetId,
  accessLevels,
  dataTypeLabel,
  renderDataset,
  renderRegionalData,
  regionalCatalogCount,
  regionalShortcuts,
  registryLabel,
  rows,
  sitemapCounts,
  sitemapPart,
  batchRows,
  optionsFor,
  institutionFor,
  projectQuery,
  recordFieldsByKind,
  datasetFields,
  researchQuery,
  rankedOverview,
  takeCursor,
  researchByActivity,
  matchInsight,
  storedScope,
  insightCap,
  type FilterCounts,
  dateOrders,
  orderWords,
  type Results,
  researchFeed,
  renderPublication,
  renderStudy,
  publicationTitle,
  displayTitle,
  publicationType,
  renderResearch,
  facetSlug,
  kindCounts,
  resultCount,
  listingPath,
  listingTitle,
  topicPath,
  rss,
  feedUrl,
  type Publication,
  type ClinicalStudy,
  type Dataset,
  type DatasetPaper,
  type ResearchDb,
  type Institution,
  type Listing,
} from "./public-directory-research";
import type { SitemapEntry } from "../content/sitemap";
import { DEFAULT_PUBLIC_ORIGIN, llmsTxt } from "../lib/canonical";
import type { RetiredEditorialSection } from "../lib/editorial-retirement";
import {
  apiPath,
  browsePath,
  createDirectoryCatalog,
  detailPrefix,
  noProjects,
  entityPath,
  httpsUrl,
  lastActivity,
  methodPath,
  projectPath,
  publicProjectId,
  type DirectoryProject,
} from "./public-directory-data";
import { renderDirectoryPage, type DirectoryNav, type DirectoryView } from "./public-directory-page";
import { directoryKinds, hasOpeningReads, navFor, optionalRows, readKinds, sharedReads, visibleKindsSql, type SharedReads, type VisibleKinds } from "./public-directory-kinds";
import { activeGroups, groupList, insightLine, partnerList, partners, pickSimilar, similarCandidates, similarListings } from "./public-directory-discover";
import {
  bridgingListings, connectionFigures, connectionsPath, figureFields, publicationFigures, renderConnections, sharedPublications,
} from "./public-directory-publications";
import { cacheKey, dataVersion, directoryUrl, defaultCache, detailVersionHeader, forCache, fromCache, responseRevisionSql, versionFromRow, type CacheStore } from "./public-directory-cache";
import { readProject, readProjectCatalog } from "./public-directory-store";
import { DirectoryTimings } from "./public-directory-timings";
import { renderResultsRegion } from "./public-directory-results";
import { counties } from "./public-directory-data";
import { healthTopic, partialDateText } from "./public-directory-ui";
import { groupedInstitutions } from "./public-directory-institution-facts";
import { icon } from "./public-directory-icons";
import {
  entityHeader,
  relatedRegionalData,
  entityHref,
  namesFor,
  organizationSchema,
  summarize,
  kindBreakdown,
  type Names,
  type ScopeField,
} from "./public-directory-entity";

const institutionRecordsSql = "SELECT record FROM research_institutions ORDER BY id";
const projectRemovalsSql = "SELECT github_id FROM public_directory_removals";
type ProjectRemoval = { github_id: string };
type InstitutionRecord = { record: string };

const parseInstitutions = (records: InstitutionRecord[]): Institution[] => records.map((row) => JSON.parse(row.record));

const sharedOptions = new WeakMap<SharedReads, {
  catalog: ReturnType<typeof createDirectoryCatalog>;
  refs: Institution[];
  options: ReturnType<typeof optionsFor>;
}>();

export async function institutionRefs(db: ResearchDb): Promise<Institution[]> {
  return parseInstitutions(await rows<InstitutionRecord>(db, institutionRecordsSql));
}

function leaders(counts: FilterCounts, sampled: number) {
  const leading = (field: "institution" | "county", limit: number) =>
    [...(counts[field] ?? [])].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, limit).map(([value, n]) => ({ value, n }));
  return { institution: leading("institution", 8), county: leading("county", 5), sampled };
}

type RemovalDb = ResearchDb;
const entityRoute = /^\/discover\/(institution|lab|topic|county)\/([^/]+)\/?$/;
const fragmentHeader = "X-Valley-Desk-Fragment";
const noStore = { "cache-control": "no-store", "cdn-cache-control": "no-store" };
const htmlHeaders = { ...noStore, "content-type": "text/html; charset=utf-8" };
// Every JSON response is public and uncredentialed, so any web origin may read it.
const jsonHeaders = { ...noStore, ...directoryApiCors, "content-type": "application/json; charset=utf-8", "x-robots-tag": "noindex" };
const isDirectoryApi = (pathname: string) => pathname.startsWith("/api/directory/");
const isPapersDrawing = (path: string) => path === papersRoute || path.startsWith(papersRoute + "/");

export function isPublicDirectoryPath(path: string) {
  return (
    ["/api/directory/listings", "/llms.txt", newPath, feedPath, connectionsPath, publicationsApi, studiesApi, datasetsApi, datasetsPath, regionalDataApi].includes(
      path.replace(/\/$/, ""),
    ) ||
    path.startsWith(publicationsApi + "/") ||
    path === studiesRoute || path.startsWith(studiesRoute + "/") ||
    [journalsPath, journalsRoute].includes(path.replace(/\/$/, "")) ||
    isPapersDrawing(path) ||
    path.startsWith("/discover/publication/") ||
    path.startsWith(studiesApi + "/") ||
    path.startsWith("/discover/study/") ||
    path.startsWith(regionalDataApi + "/") ||
    path.startsWith("/discover/regional-data/") ||
    path.startsWith(datasetsApi + "/") ||
    path.startsWith("/discover/dataset/") ||
    path.startsWith("/discover/sitemap/") ||
    decodedPublicPath(path).replace(/\/$/, "") === "/sitemap.xml" ||
    path === "/" ||
    /^\/discover\/?$/.test(path) ||
    path === browsePath ||
    path === browsePath + "/" ||
    path === methodPath ||
    path === methodPath + "/" ||
    path.startsWith(detailPrefix) ||
    entityRoute.test(path) ||
    path === apiPath ||
    path.startsWith(apiPath + "/")
  );
}

export async function removalIds(db?: RemovalDb) {
  if (!db) throw new Error("Removal database unavailable");
  return projectRemovalIds(await rows<ProjectRemoval>(db, projectRemovalsSql));
}

function projectRemovalIds(records: ProjectRemoval[]) {
  if (!records.every((row) => typeof row?.github_id === "string")) throw new Error("Invalid removal record");
  return new Set(records.map((row) => row.github_id));
}

function publicProject(project: DirectoryProject) {
  const {
    id,
    code,
    name,
    purpose,
    description,
    topic,
    label,
    institution,
    county,
    connection,
    source,
    paper,
    language,
    license,
    updated,
    added,
    owner,
    lab,
    stars,
    topics,
    homepage,
    created,
    pushed,
    archived,
    papers,
    checked,
  } = project;
  return {
    id,
    code: httpsUrl(code),
    name,
    purpose,
    description,
    topic,
    label,
    institution,
    county,
    connection,
    source: httpsUrl(source),
    paper: httpsUrl(paper),
    language,
    license,
    updated,
    added,
    owner: owner ? { login: owner.login, name: owner.name, kind: owner.kind } : undefined,
    lab,
    stars,
    topics,
    homepage: httpsUrl(homepage),
    created,
    pushed,
    archived,
    checked,
    papers: papers?.map(({ title, url, doi, year, venue }) => ({ title, url: httpsUrl(url), doi, year, venue })),
  };
}

function decode(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return "";
  }
}

/** The id in the last part of a path. Empty when the path continues or cannot be decoded. */
const pathId = (segment: string) => segment.includes("/") ? "" : decode(segment);

const publicationPath = "/discover/publication/";
const paperRemovalSql = "SELECT id FROM publication_removals WHERE id=?";
const paperSql = "SELECT record FROM research_visible WHERE kind='publication' AND id=?";
const studyRemovalSql = "SELECT id FROM study_removals WHERE id=?";
const studySql = "SELECT record FROM research_visible WHERE kind='study' AND id=?";
const datasetStateSql = "SELECT (SELECT enabled FROM dataset_visibility WHERE id=1) enabled,EXISTS(SELECT 1 FROM dataset_removals WHERE id=?) removed";
const datasetSql = "SELECT record FROM research_visible WHERE kind='dataset' AND id=?";

type DatasetState = { enabled: number | null; removed: number };
type DetailRows = [{ id: string }, DatasetState, InstitutionRecord];
type OpeningRows = [ProjectRemoval, VisibleKinds, InstitutionRecord, ...DetailRows];

/** The one paper, study or dataset a page or API path names, or nothing if the path names none. */
function detailRecord(path: string): { kind: "publication" | "study" | "dataset"; id: string } | undefined {
  const after = (...prefixes: string[]) => prefixes.filter((prefix) => path.startsWith(prefix)).map((prefix) => path.slice(prefix.length))[0];
  const paper = after(publicationPath, publicationsApi + "/");
  if (paper !== undefined) {
    const id = pathId(paper);
    return id ? { kind: "publication", id } : undefined;
  }
  const study = after("/discover/study/", studiesApi + "/");
  if (study !== undefined) {
    const id = decode(study);
    return studyId.test(id) ? { kind: "study", id } : undefined;
  }
  const dataset = after("/discover/dataset/", datasetsApi + "/");
  if (dataset !== undefined && !dataset.includes("/")) {
    const id = decode(dataset);
    return datasetId.test(id) ? { kind: "dataset", id } : undefined;
  }
  return undefined;
}

const scopedRoute = /^\/discover\/(institution|topic|county)\/([^/]+)$/;
const institutionPaths = new Set<string>(["/", browsePath, newPath, feedPath, connectionsPath, datasetsPath,
  "/api/directory/listings", publicationsApi, studiesApi, datasetsApi, regionalDataApi]);
const showsInstitutions = (path: string) => institutionPaths.has(path) || scopedRoute.test(path) ||
  path.startsWith("/discover/study/") || path.startsWith("/discover/dataset/");

function detailQueries(detail: ReturnType<typeof detailRecord>): Parameters<typeof batchRows<DetailRows>>[1] {
  const only = (kind: string, sql: string): [string, string] | null => detail?.kind === kind ? [sql, detail.id] : null;
  return [
    only("publication", paperRemovalSql) ?? only("study", studyRemovalSql),
    only("dataset", datasetStateSql),
    only("publication", paperSql) ?? only("study", studySql) ?? only("dataset", datasetSql),
  ];
}

/** Read the named record and its removal in the same snapshot as the live revision.
 *  On older schemas or a failed batch the caller uses the normal version and opening reads. */
async function detailVersion(db: RemovalDb, detail: NonNullable<ReturnType<typeof detailRecord>>, build: string) {
  const [removals, dataset, records, versions] = await batchRows<[...DetailRows, unknown]>(db, [
    ...detailQueries(detail), [responseRevisionSql],
  ]);
  const version = await versionFromRow(versions[0], build);
  return version?.revision ? { version, fetched: { removals, dataset, records } } : undefined;
}
type FetchedDetail = NonNullable<Awaited<ReturnType<typeof detailVersion>>>["fetched"];

/** Leave out any reads already made for this request or held for its revision. */
function openingReads(path: string, held: SharedReads | undefined, fetched?: FetchedDetail) {
  const detail = detailRecord(path);
  return {
    detail,
    queries: [
      held?.removed || held?.loadingRemovals ? null : [projectRemovalsSql],
      held?.kinds ? null : [visibleKindsSql],
      showsInstitutions(path) && !held?.institutions ? [institutionRecordsSql] : null,
      ...detailQueries(fetched ? undefined : detail),
    ] as Parameters<typeof batchRows<OpeningRows>>[1],
  };
}

export function directoryNotFound(origin: string, nonce?: string, head = false, nav: DirectoryNav = {}) {
  return new Response(head ? null : renderDirectoryPage({ kind: "not-found" }, noProjects, origin, nonce, nav), {
    status: 404,
    headers: { ...htmlHeaders, "x-robots-tag": "noindex" },
  });
}

export function retiredDirectoryPage(
  section: RetiredEditorialSection,
  origin: string,
  nonce: string,
  head: boolean,
  nav: DirectoryNav = {},
) {
  return new Response(
    head ? null : renderDirectoryPage({ kind: "retired", section }, noProjects, origin, nonce, nav),
    {
      status: 410,
      headers: { ...htmlHeaders, "x-robots-tag": "noindex" },
    },
  );
}

export async function publicDirectorySitemap(db: RemovalDb | undefined, origin: string): Promise<SitemapEntry[]> {
  const removed = await removalIds(db);
  const { catalog } = await readProjectCatalog(db!);
  return projectSitemap(catalog, removed, origin);
}

function projectSitemap(catalog: ReturnType<typeof createDirectoryCatalog>, removed: Set<string>, origin: string): SitemapEntry[] {
  return [
    ...["/", browsePath, methodPath, newPath, "/discover/connect", impactPath, ...(supportOpen() ? [supportPath] : [])].map((path) => ({ loc: origin + path })),
    ...catalog.publishedEntities(removed).map((entity) => ({ loc: origin + entityPath(entity) })),
    ...catalog.projects(removed).map((project) => ({
      loc: origin + projectPath(project),
      lastmod: lastActivity(project) || undefined,
    })),
  ];
}

/** Stable query string for a filtered view's self-referencing canonical URL. */
function canonicalQuery(params: URLSearchParams) {
  const next = new URLSearchParams([...params].filter(([key, value]) => value && key !== "view"));
  next.sort();
  return next.toString();
}

/** A readable name for a filtered view, built from the parameters in the URL. */
function describeQuery(params: URLSearchParams, names: Names, added = false, repositories = new Map<string, string>(), regionalDataAvailable = false) {
  const kind = params.get("kind");
  const parts = [kind === "publication" ? "Publications" : kind === "project" ? "Research software" : kind === "study" ? "Clinical studies" : kind === "dataset" ? "Datasets" : kind === "regional-data" && regionalDataAvailable ? "Regional data" : "Healthcare research"];
  const q = params.get("q")?.trim();
  if (q) parts.push(`matching “${q.slice(0, 80)}”`);
  const datatype = params.getAll("datatype").filter(Boolean).map((t) => dataTypeLabel(facetSlug(t).replaceAll("-", " ")).toLowerCase());
  if (datatype.length) parts.push("of " + datatype.join(" or ") + " data");
  const access = params.getAll("access").filter(Boolean).map((a) => accessLevels[facetSlug(a) as Dataset["access"]]?.name.toLowerCase() ?? a);
  if (access.length) parts.push(`with ${access.join(" or ")} access`);
  const repository = params.getAll("repository").filter(Boolean).map((r) => repositories.get(facetSlug(r)) ?? r);
  if (repository.length) parts.push("in " + repository.join(" or "));
  const topic = params.getAll("topic").filter(Boolean).map((t) => names.topic(facetSlug(t)));
  if (topic.length) parts.push("on " + topic.join(" or "));
  const institution = params.getAll("institution").filter(Boolean).map((i) => names.institution(i));
  if (institution.length) parts.push((kind === "study" ? "listing " : "from ") + institution.join(" or "));
  const county = params.getAll("county").filter(Boolean).map((c) => names.county(facetSlug(c)) + " County");
  if (county.length) parts.push((kind === "study" && institution.length ? "and a site in " : "in ") + county.join(" or "));
  const label = params.getAll("label").filter(Boolean);
  if (label.length) parts.push(`with ${label.join(" or ")} evidence`);
  const order = added ? "" : orderWords(kind, params.get("sort"));
  if (order) parts.push(order);
  const page = Number(params.get("page"));
  return parts.join(" ") + (page > 1 ? `, page ${page}` : "");
}

/**
 * A search result's heading. The search box and filters already show the query, so the heading
 * is for screen readers and outlines only. The breadcrumb stays when it names a scope or section.
 */
function filteredHeader(crumbs: [string, string][], described: string, profile = false) {
  return `<header class="results-head">${crumbs.length > 1 ? `<nav class="breadcrumb" aria-label="Breadcrumb">${crumbs
    .map(([name, href]) => `<a href="${html(href)}"${profile && href === browsePath ? " data-results-back" : ""}>${html(name)}</a>`)
    .join('<span aria-hidden="true">/</span>')}</nav>` : ""}<h1 class="sr-only">${html(described)}</h1></header>`;
}

const highwireDate = (value: string) => value.replaceAll("-", "/");

/** Highwire Press tags read by scholarly indexes. Values come from the record unchanged. */
function citationMeta(p: Publication) {
  const tag = (name: string, value?: string | null) => (value ? `<meta name="${name}" content="${html(value)}">\n    ` : "");
  return (
    tag("citation_title", publicationTitle(p)) +
    p.authors.map((a) => tag("citation_author", a.name)).join("") +
    tag("citation_publication_date", p.published ? highwireDate(p.published) : null) +
    tag(p.type === "preprint" ? "citation_publisher" : "citation_journal_title", p.venue) +
    tag("citation_doi", p.doi) +
    tag("citation_pmid", p.pmid) +
    tag("citation_fulltext_html_url", p.open_access?.url)
  );
}

function publicationDescription(p: Publication, refs: Institution[]) {
  const what = [publicationType(p.type), p.venue ? `in ${p.venue}` : "", partialDateText(p.published) ? `(${partialDateText(p.published)})` : ""]
    .filter(Boolean)
    .join(" ");
  const where = p.institutions.map((id) => refs.find((r) => r.id === id)?.name ?? id);
  return `${what}. ${p.label} regional connection: ${p.connection} Listed in The Valley Desk under ${where.join(", ")}${p.counties.length ? ", " + p.counties.map((c) => c + " County").join(", ") : ""}.`;
}

/** The directory page is an item page about the article; the article is its main entity. */
function publicationSchema(p: Publication, origin: string) {
  const ids = [
    p.doi && { "@type": "PropertyValue", propertyID: "DOI", value: p.doi },
    p.pmid && { "@type": "PropertyValue", propertyID: "PMID", value: p.pmid },
    p.pmcid && { "@type": "PropertyValue", propertyID: "PMCID", value: p.pmcid },
    p.arxiv && { "@type": "PropertyValue", propertyID: "arXiv", value: p.arxiv },
  ].filter(Boolean);
  const same = [p.url, p.open_access?.url].filter((u): u is string => !!u && /^https:\/\//.test(u));
  return {
    "@type": "ItemPage",
    url: origin + pubPath(p.id),
    name: displayTitle(p),
    isPartOf: { "@id": origin + "/#website" },
    mainEntity: {
      "@type": "ScholarlyArticle",
      headline: displayTitle(p).slice(0, 110),
      name: displayTitle(p),
      genre: publicationType(p.type),
      ...(p.published ? { datePublished: p.published } : {}),
      author: p.authors.map((a) => ({ "@type": "Person", name: a.name })),
      ...(p.venue ? { isPartOf: { "@type": p.type === "preprint" ? "Organization" : "Periodical", name: p.venue } } : {}),
      ...(ids.length ? { identifier: ids } : {}),
      ...(same.length ? { sameAs: [...new Set(same)] } : {}),
      about: p.topic,
      ...(p.terms.length || p.keywords?.length ? { keywords: [...p.terms, ...(p.keywords ?? [])] } : {}),
      ...(p.funders?.length ? { funder: p.funders.map((name) => ({ "@type": "Organization", name })) } : {}),
    },
  };
}

/** schema.org Dataset for a dataset page. Values come from the record; papers are cited by their pages. */
function datasetSchema(d: Dataset, papers: DatasetPaper[], refs: Institution[], origin: string) {
  return {
    "@type": "Dataset",
    "@id": origin + datasetPath(d.id) + "#dataset",
    name: d.title,
    description: d.summary,
    url: origin + datasetPath(d.id),
    sameAs: d.url,
    identifier: [d.id, ...d.accessions.filter((a) => a !== d.id)],
    ...(d.license ? { license: d.license } : {}),
    ...(d.access === "open" ? { isAccessibleForFree: true } : { conditionsOfAccess: accessLevels[d.access]?.explain }),
    ...(d.released ? { datePublished: d.released } : {}),
    keywords: [dataTypeLabel(d.data_type), d.topic],
    creator: d.institutions.map((id) => ({ "@type": "Organization", name: refs.find((r) => r.id === id)?.name ?? id })),
    ...(papers.length
      ? { citation: papers.map((p) => (p.title ? origin + pubPath(p.id) : /^doi:/.test(p.id) ? "https://doi.org/" + p.id.slice(4) : p.id)) }
      : {}),
    publisher: { "@type": "Organization", name: d.repository },
    distribution: {
      "@type": "DataDownload",
      contentUrl: d.url,
      ...(d.format ? { encodingFormat: d.format } : {}),
      ...(d.size ? { contentSize: d.size } : {}),
    },
    includedInDataCatalog: { "@id": origin + "/#catalog" },
  };
}

/** Papers a dataset names, with the title of each one the directory lists (by ID or alternate ID). */
async function datasetPapers(db: ResearchDb, d: Dataset): Promise<DatasetPaper[]> {
  if (!d.papers.length) return [];
  const found = await rows<{ paper: string; id: string; title: string }>(
    db,
    "SELECT p.value paper,v.id,v.title FROM json_each(?) p JOIN research_visible v ON v.kind='publication' AND (v.id=p.value OR v.id IN (SELECT id FROM research_facets WHERE field='alternate' AND value=p.value))",
    JSON.stringify(d.papers),
  );
  const seen = new Set<string>();
  return d.papers
    .map((paper) => found.find((row) => row.paper === paper) ?? { paper, id: paper, title: undefined })
    .filter((paper) => !seen.has(paper.id) && !!seen.add(paper.id))
    .map(({ id, title, paper }) => ({ id, title, relation: d.paper_provenance?.find((v) => v.paper === (paper ?? id))?.relation ?? "linked" }));
}

/**
 * Choices for the datasets page filters, from the visible datasets only, so no filter offers an empty value.
 * With regional data the query starts from the two kinds' listings: they are a small part of the
 * directory, and starting from the facets reads every facet row of every kind.
 */
async function datasetFacetChoices(db: ResearchDb, readNames: () => Promise<Names>, regional = false, kind?: string | null) {
  const source = !regional || kind === "dataset" ? "SELECT id,record FROM research_visible WHERE kind='dataset'"
    : kind === "regional-data" ? "SELECT id,record FROM research_visible WHERE kind='regional-data'"
    : "SELECT id,record FROM research_visible WHERE kind='dataset' UNION ALL SELECT id,record FROM research_visible WHERE kind='regional-data'";
  // Collection totals and regional metadata come only from visible rows. Keep this
  // separate from the many-to-many facet join, which would multiply the totals.
  const [found, groups] = await batchRows<[
    { field: string; value: string; name: string | null },
    { kind: string; publisher: string | null; granularity: string | null; time_span: string | null; n: number },
  ]>(db, [
    [`SELECT f.field,f.value,max(CASE f.field WHEN 'repository' THEN json_extract(v.record,'$.repository')
      WHEN 'datatype' THEN json_extract(v.record,'$.data_type') WHEN 'topic' THEN json_extract(v.record,'$.topic') END) name
      FROM (${source}) v CROSS JOIN research_facets f ON f.id=v.id
      WHERE f.field IN ('access','datatype','repository','institution','county','topic') GROUP BY f.field,f.value ORDER BY f.field,f.value`],
    regional ? [`SELECT 'dataset' kind,NULL publisher,NULL granularity,NULL time_span,count(*) n FROM research_visible WHERE kind='dataset'
      UNION ALL SELECT 'regional-data',json_extract(record,'$.publisher'),json_extract(record,'$.granularity'),
        json_extract(record,'$.time_span'),count(*) FROM research_visible WHERE kind='regional-data' GROUP BY 2,3,4`] : null,
  ]);
  const names = await readNames();
  const regionalChoices = (name: "publisher" | "granularity" | "time_span", label: string, all: string) => ({
    name, label, all, choices: [...new Set(groups.flatMap((g) => g[name] ? [g[name]!] : []))].sort().map((v): [string, string] => [v, v]),
  });
  const has = (name: string) => groups.some((g) => g.kind === name && g.n > 0);
  const pick = (field: string) => found.filter((row) => row.field === field);
  const sorted = (choices: [string, string][]) => choices.sort((a, b) => a[1].localeCompare(b[1]));
  const repositories = new Map(pick("repository").map((r) => [r.value, r.name ?? r.value]));
  return {
    repositories,
    facets: [
      // Datasets made by regional research and public datasets about the region share one list.
      { name: "kind", label: "Collection", all: "All collections", choices: has("dataset") && has("regional-data")
        ? [["dataset", "Research datasets"], ["regional-data", "Regional public data"]] as [string, string][] : [] },
      ...(kind === "regional-data" ? [
        regionalChoices("publisher", "Publisher", "All publishers"),
        regionalChoices("granularity", "Geography", "All geographies"),
        regionalChoices("time_span", "Time period", "All time periods"),
      ] : [
      { name: "access", label: "Access", all: "Any access", choices: (Object.keys(accessLevels) as Dataset["access"][]).filter((a) => pick("access").some((r) => r.value === a)).map((a): [string, string] => [a, accessLevels[a].name]) },
      { name: "datatype", label: "Data type", all: "All data types", choices: sorted(pick("datatype").map((r): [string, string] => [r.value, dataTypeLabel(r.name ?? r.value)])) },
      { name: "repository", label: "Repository", all: "All repositories", choices: sorted([...repositories]) },
      { name: "institution", label: "Institution", all: "All institutions", choices: groupedInstitutions(pick("institution").map((r): [string, string] => [r.value, names.institution(r.value)])) },
      ]),
      { name: "county", label: "County", all: "All counties", choices: sorted(pick("county").map((r): [string, string] => [r.value, names.county(r.value)])) },
      { name: "topic", label: "Topic", all: "All topics", choices: sorted(pick("topic").map((r): [string, string] => [r.value, r.name ?? names.topic(r.value)]).filter(([, n]) => healthTopic(n))) },
    ],
  };
}

type DirectoryCacheOptions = { store?: CacheStore; build?: string; assetVersion?: string; timings?: boolean; commons?: boolean; commonsDb?: CommonsDb; waitUntil?: (work: Promise<unknown>) => void };

/**
 * Serves a directory request, reusing a response from the edge cache while the data version it
 * was built from is unchanged. Only successful GET responses are cached.
 */
export async function servePublicDirectory(
  request: Request,
  db?: RemovalDb,
  origin = DEFAULT_PUBLIC_ORIGIN,
  nonce?: string,
  catalog?: ReturnType<typeof createDirectoryCatalog>,
  publicationsEnabled = false,
  cache: DirectoryCacheOptions = {},
): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (request.method === "OPTIONS" && isDirectoryApi(path)) return directoryPreflight();
  const timings = new DirectoryTimings(cache.timings === true, path);
  const reads = new DirectoryReads();
  const start = performance.now();
  let response: Response | undefined;
  try {
    const observed = db && reads.observe(db);
    const detail = request.method === "GET" || request.method === "HEAD"
      ? /^\/(discover|api\/directory)\/regional-data\/([^/]+)\/?$/.exec(path) : null;
    const id = detail && decode(detail[2]);
    const regional = id && regionalDataId.test(id);
    const fresh = () => renderPublicDirectory(request, observed, origin, nonce, catalog, publicationsEnabled,
      undefined, undefined, cache.assetVersion, timings, reads, cache.commons === true, cache.commonsDb);
    // The JSON detail needs neither navigation nor a project catalog. A single
    // live read also checks removal on every request, without a cached revision.
    const snapshot = async (db: ResearchDb, key: string) => {
      const json = (status: number, body: unknown) =>
        new Response(request.method === "HEAD" ? null : JSON.stringify(body), { status, headers: jsonHeaders });
      try {
        const result = await timings.measure("regionalDetail", () => regionalDataSnapshot(db, key, publicationsEnabled));
        return json(result.status, result.body);
      } catch (error) {
        // Pre-0056 installations can lack the profile table. Let the existing
        // compatibility path check the live gates and omit optional metadata.
        if (error instanceof DirectoryQueryError ? error.fault === "missing_table" : /no such table:/i.test(String(error))) {
          return fresh();
        }
        reads.unavailable(pageName(path), error);
        return json(503, { error: "directory_unavailable" });
      }
    };
    const apiDetail = regional && detail?.[1] === "api/directory" && observed ? () => snapshot(observed, id) : undefined;
    response = apiDetail ? await apiDetail() :
      await cachedDirectory(request, observed, origin, nonce, catalog, publicationsEnabled, cache, timings, reads);
    if (response.status === 503 && regional) {
      // Imports can change both the record and its visibility. Repeat all checks
      // without using an earlier revision, cached opening reads or cache writes.
      if (await reads.retryImport(request.signal)) response = await (apiDetail ?? fresh)();
    }
    if (response.status === 503) {
      const delay = reads.retryAfter(Boolean(regional));
      if (delay) {
        response.headers.set("Retry-After", delay);
        if (isDirectoryApi(path)) response.headers.append("Access-Control-Expose-Headers", "Retry-After");
      }
    }
    return timings.finish(response);
  } finally {
    timings.stop();
    reads.finish(pageName(path), response, performance.now() - start);
  }
}

async function cachedDirectory(
  request: Request,
  db: RemovalDb | undefined,
  origin: string,
  nonce: string | undefined,
  catalog: ReturnType<typeof createDirectoryCatalog> | undefined,
  publicationsEnabled: boolean,
  cache: DirectoryCacheOptions,
  timings: DirectoryTimings,
  reads: DirectoryReads,
): Promise<Response> {
  const store = cache.store ?? defaultCache();
  // A result page may consult the separate Commons catalog. Such pages cannot
  // share the directory-only revision, even when Commons returns no matches.
  let consultedCommons = false;
  const commonsDb = cache.commonsDb && {
    prepare(sql: string) {
      consultedCommons = true;
      return cache.commonsDb!.prepare(sql);
    },
  };
  const render = (projectRevision?: string, version?: string, revision?: string, fetched?: FetchedDetail) =>
    renderPublicDirectory(request, db, origin, nonce, catalog, publicationsEnabled, projectRevision, revision, cache.assetVersion, timings, reads, cache.commons === true, commonsDb,
      store && version && publicationsEnabled ? { store, build: version, directoryDb: db?.identity ?? db, observe: reads.projection, signal: request.signal, waitUntil: cache.waitUntil } : undefined, fetched);
  // The directory revision doesn't cover measure and site counts in the separate Commons database.
  const liveRegional = cache.commons && cache.commonsDb && new URL(request.url).pathname.startsWith("/discover/regional-data/");
  if (request.method !== "GET" || !store || liveRegional) return render();
  const build = `${cache.build ?? ""}:${publicationsEnabled}:${cache.commons === true}:${origin}`;
  const variant = request.headers.get(fragmentHeader) === "results" ? "fragment" : "page";
  const match = (key: Request) => timings.measure("edge", () => store.match(key).catch(() => undefined));
  // Check for a stored detail before choosing the D1 batch. Its private version must still
  // match the current build, origin, flags and live revisions before we use the response.
  const path = new URL(request.url).pathname.replace(/\/$/, "");
  const detail = publicationsEnabled && db?.batch ? detailRecord(path) : undefined;
  const detailKey = detail && cacheKey(request, "detail-v1", variant);
  const stored = detailKey && await match(detailKey);
  // Cold requests still batch the record with all opening reads and share one
  // removal lookup. Once warm, only the record and the live revision are needed.
  const combined = detail && db && !stored && hasOpeningReads(db.identity ?? db, showsInstitutions(path))
    ? await timings.measure("version", () => detailVersion(db, detail, build).catch(() => undefined))
    : undefined;
  const version = combined?.version ?? await timings.measure("version", () => dataVersion(db, build));
  if (!version) return render();
  const key = detailKey ?? cacheKey(request, version.response, variant);
  const cached = detailKey ? stored : await match(key);
  if (cached && (!detailKey || cached.headers.get(detailVersionHeader) === version.response)) {
    return fromCache(cached, nonce);
  }
  const response = await render(version.projectRevision, version.response, version.revision, combined?.fetched);
  if (consultedCommons) return response;
  if (response.status === 200 && response.headers.get("x-directory-project-source") !== "fallback") {
    const saving = forCache(response, nonce).then((copy) => {
      if (detailKey) copy.headers.set(detailVersionHeader, version.response);
      return store.put(key, copy);
    }).catch(() => undefined);
    if (cache.waitUntil) cache.waitUntil(saving);
    else await saving;
  }
  const headers = new Headers(response.headers);
  headers.set("x-directory-cache", "miss");
  return new Response(response.body, { status: response.status, headers });
}

async function renderPublicDirectory(
  request: Request,
  db: RemovalDb | undefined,
  origin: string,
  nonce: string | undefined,
  suppliedCatalog: ReturnType<typeof createDirectoryCatalog> | undefined,
  publicationsEnabled: boolean,
  projectRevision: string | undefined,
  revision: string | undefined,
  assetVersion: string | undefined,
  timings: DirectoryTimings,
  reads: DirectoryReads,
  commons = false,
  commonsDb?: CommonsDb,
  projections?: ResearchDb["projections"],
  prefetched?: FetchedDetail,
): Promise<Response> {
  const head = request.method === "HEAD";
  const { pathname, search, searchParams } = directoryUrl(request);
  const api = isDirectoryApi(pathname);
  if (request.method !== "GET" && !head) {
    return new Response(null, { status: 405, headers: api ? { ...noStore, ...directoryApiCors, allow: "GET, HEAD, OPTIONS" } : { ...noStore, allow: "GET, HEAD" } });
  }
  const path = pathname.replace(/\/$/, "") || "/";
  const fragment = request.headers.get(fragmentHeader) === "results";
  let catalog = suppliedCatalog ?? noProjects;
  let source: "fallback" | "d1" | undefined;
  const projectSource = (): Record<string, string> => source ? { "x-directory-project-source": source } : {};
  let hasPubs = false, hasStudies = false, hasDatasets = false, hasRegionalData = false;
  const page = (view: DirectoryView, status: number) => {
    const end = timings.start("shell");
    const renderFragment =
      fragment && view.kind === "results" && (view.data.scope?.entity.kind !== "county" || view.data.total > 0);
    const headers = view.kind === "results" ? { ...htmlHeaders, vary: fragmentHeader } : htmlHeaders;
    const response = new Response(
      head
        ? null
        : renderFragment
          ? renderResultsRegion(catalog, view.data)
          : renderDirectoryPage(view, catalog, origin, nonce, navFor({ hasPubs, hasStudies, hasDatasets, hasRegionalData }, pathname + search, commons), assetVersion),
      {
        status,
        headers: { ...headers, ...projectSource(), ...(status >= 400 ? { "x-robots-tag": "noindex" } : {}) },
      },
    );
    end();
    return response;
  };
  const json = (value: () => unknown, status = 200) =>
    new Response(head ? null : JSON.stringify(value()), { status, headers: { ...jsonHeaders, ...projectSource() } });
  const redirect = (path: string) => new Response(null, { status: 308, headers: { ...noStore, location: path } });

  let removed: Set<string>;
  const held = publicationsEnabled && revision && db ? sharedReads(db.identity ?? db, revision) : undefined;
  const opening = openingReads(path, held, prefetched);
  // Individual reads support older schemas. DirectoryReads blocks further
  // submissions after an explicit overload. Removals still fail closed.
  const batch = publicationsEnabled && projectRevision && db?.batch && opening.queries.some(Boolean)
    ? timings.measure("preflight", () => batchRows<OpeningRows>(db, opening.queries).catch(() => undefined))
    : undefined;
  // Each request has already checked its own revision. Only share the validated
  // project ids for that binding and revision. Detail reads stay with their caller.
  const readRemovals = async () => {
    const result = await batch;
    return result ? projectRemovalIds(result[0]) : timings.measure("removals", () => removalIds(db));
  };
  try {
    if (!held) removed = await readRemovals();
    else if (held.removed) removed = held.removed;
    else if (held.loadingRemovals) removed = await held.loadingRemovals;
    else {
      const loading = readRemovals();
      held.loadingRemovals = loading;
      // Keep the initiating request alive if its client disconnects during D1 I/O.
      try {
        projections?.waitUntil?.(loading.catch(() => undefined));
        removed = held.removed = await loading;
      } finally {
        delete held.loadingRemovals;
      }
    }
  } catch (error) {
    reads.unavailable("removals", error);
    return api ? json(() => ({ error: "directory_unavailable" }), 503) : page({ kind: "unavailable", importing: reads.importing() }, 503);
  }

  const preflight = await batch;
  // The named record with its own removal, when the batch read them.
  const fetched = prefetched ?? (opening.detail && preflight
    ? { removals: preflight[3], dataset: preflight[4], records: preflight[5] }
    : undefined);
  const institutions = async () => {
    const refs = held?.institutions ?? (preflight && showsInstitutions(path)
      ? parseInstitutions(preflight[2])
      : await timings.measure("institutions", () => institutionRefs(researchDb)));
    if (held) held.institutions = refs;
    return refs;
  };
  // When publications are disabled, every directory read must exclude their associated
  // collections too. Stored kind and partner summaries aggregate those collections, so force direct counts.
  // This wrapper applies only to read queries issued below; cache versioning uses the real DB.
  let bypassSummaries = !publicationsEnabled;
  const researchDb: ResearchDb = {
    projections,
    batch: db?.batch?.bind(db),
    prepare(sql) {
      if (!publicationsEnabled) sql = sql.replace(/\bresearch_visible\b/g, "(SELECT * FROM research_visible WHERE kind IN ('project','regional-data'))");
      if (bypassSummaries) sql = sql.replace(/\bresearch_summary_kinds\b/g, "(SELECT * FROM research_summary_kinds WHERE 0)")
        .replace(/\bresearch_pair_(pages|insights)\b/g, "(SELECT * FROM research_pair_$1 WHERE 0)")
        .replace(/\bresearch_summary_partners\b/g, "(SELECT * FROM research_summary_partners WHERE 0)")
        .replace(/\bresearch_summary_dataset_partners\b/g, "(SELECT * FROM research_summary_dataset_partners WHERE 0)");
      return db!.prepare(sql);
    },
  };
  const combinedApi = path === "/api/directory/listings";
  const pubApi = path === publicationsApi || path.startsWith(publicationsApi + "/");
  const studyApi = path === studiesApi || path.startsWith(studiesApi + "/");
  const regionalList = path === regionalDataApi;
  const datasetList = path === datasetsApi;
  const datasetsLanding = path === datasetsPath;
  const scoped = scopedRoute.exec(path);
  const catalogsAndLists = scoped || path === browsePath || path === newPath || path === feedPath ||
    combinedApi || path === publicationsApi || path === studiesApi || datasetList || datasetsLanding;
  const detail = path.startsWith(publicationPath) || path.startsWith(publicationsApi + "/");
  const xml = (value: string, type = "application/xml") =>
    new Response(head ? null : value, { headers: { ...noStore, ...projectSource(), "content-type": type + "; charset=utf-8" } });
  const unavailable = () =>
    api || pubApi ? json(() => ({ error: "directory_unavailable" }), 503) : page({ kind: "unavailable", importing: reads.importing() }, 503);
  let linked: { title: string; url: string }[] = [];
  let mentions: { title: string; url: string }[] = [];
  let research: Listing[] = [];
  let catalogReady: Promise<void> | undefined;
  try {
    let regionalEnabled: boolean | undefined;
    const regionalRoute = regionalList || path.startsWith(regionalDataApi + "/") || path.startsWith("/discover/regional-data/")
      || (Boolean(catalogsAndLists) && searchParams.get("kind") === "regional-data");
    const visible = preflight?.[1][0];
    const kinds = held?.kinds ?? (visible
      ? directoryKinds(visible)
      : await timings.measure("kinds", () => readKinds(researchDb, publicationsEnabled, regionalRoute)));
    if (held) held.kinds = kinds;
    ({ hasPubs, hasStudies, hasDatasets, hasRegionalData, regionalEnabled } = kinds);
    if (hasRegionalData && !hasPubs) bypassSummaries = true;
    if (path === studiesRoute || path.startsWith(studiesRoute + "/")) {
      const parts = path === studiesRoute ? [] : path.slice(studiesRoute.length + 1).split("/");
      const body = hasStudies ? await studiesDrawing(researchDb, parts) : undefined;
      return body ? new Response(head ? null : body, { headers: { ...jsonHeaders, ...projectSource() } })
        : json(() => ({ error: "drawing_not_found" }), 404);
    }
    if (path === journalsPath || path === journalsRoute) {
      if (!hasPubs) return api ? json(() => ({ error: "drawing_not_found" }), 404) : page({ kind: "not-found" }, 404);
      const result = await journalData(researchDb, searchParams);
      if (path === journalsPath) {
        const view = renderJournals(result);
        return page({ kind: "research", ...view, breadcrumbs: [["Directory", browsePath], [view.title, path]] }, 200);
      }
      if (!result) return json(() => ({ error: "journal_index_unavailable" }), 503);
      const format = journalFormat(searchParams);
      if (format === "records" || format === "chart") {
        return new Response(head ? null : journalCsv(result, format === "records"), {
          headers: { ...jsonHeaders, "content-type": "text/csv; charset=utf-8",
            "content-disposition": `attachment; filename="journals-${result.mode}-${format}-${result.page}.csv"` },
        });
      }
      return json(() => result);
    }
    if (isPapersDrawing(path)) {
      const parts = path.slice(papersRoute.length + 1).split("/").filter(Boolean).map(decode);
      const answer = hasPubs && (parts[0] !== "trials" || hasStudies) ? await papersDrawing(researchDb, parts) : undefined;
      return answer ? json(() => answer) : json(() => ({ error: "drawing_not_found" }), 404);
    }
    if (!suppliedCatalog && path.startsWith(apiPath + "/")) {
      const id = decode(pathname.slice(apiPath.length + 1));
      if (!/^[1-9][0-9]{0,19}$/.test(id)) return json(() => ({ error: "project_not_found" }), 404);
      if (removed.has(id)) return json(() => ({ error: "project_removed" }), 410);
      const result = await readProject(researchDb, id, removed);
      source = result.fallback ? "fallback" : "d1";
      const project = result.project;
      return project ? json(() => ({ project: publicProject(project) })) : json(() => ({ error: "project_not_found" }), 404);
    }
    if (!suppliedCatalog && !regionalList && !path.startsWith(regionalDataApi + "/") && !path.startsWith("/discover/regional-data/") && path !== methodPath && path !== "/llms.txt" &&
        (path !== "/sitemap.xml" && !path.startsWith("/discover/sitemap/") || path === "/discover/sitemap/directory.xml")) {
      const loadCatalog = async () => {
        const endCatalog = timings.start("catalog");
        const result = await readProjectCatalog(db!, projectRevision, undefined, projections?.waitUntil);
        endCatalog(result.fallback ? "fallback" : result.cached ? "warm" : "cold");
        catalog = result.catalog;
        source = result.fallback ? "fallback" : "d1";
      };
      if (catalogsAndLists) {
        // Querying visible records only needs institution references. The catalog
        // can load in parallel, then apply project removals when shaping the response.
        catalogReady = loadCatalog();
        catalogReady.catch(() => undefined);
      } else {
        await loadCatalog();
      }
    }
    if (path.startsWith("/discover/study/") || path.startsWith(studiesApi + "/")) {
      const id = decode(path.slice((studyApi ? studiesApi : "/discover/study").length + 1));
      const missing = () => studyApi ? json(() => ({ error: "study_not_found" }), 404) : page({ kind: "not-found" }, 404);
      if (!studyId.test(id) || !hasPubs) return missing();
      if (!fetched && !(await rows(researchDb, "SELECT name FROM sqlite_master WHERE type='table' AND name='study_removals'")).length) return missing();
      if ((fetched?.removals ?? await rows(researchDb, studyRemovalSql, id)).length) {
        return studyApi ? json(() => ({ error: "study_removed" }), 410) : page({ kind: "study-removed" }, 410);
      }
      const [entry] = fetched?.records ?? await rows<InstitutionRecord>(researchDb, studySql, id);
      if (!entry) return missing();
      const study = await studyWithDetails(researchDb, JSON.parse(entry.record) as ClinicalStudy);
      if (studyApi) return json(() => ({ study }));
      const similar = await similarListings(researchDb, { kind: "study", record: study }, []);
      return page({
        kind: "research",
        title: study.title,
        summary: `${registryLabel(study.type)} ${study.id}. Study sites in ${study.counties.map((county) => county + " County").join(", ")}. Source ClinicalTrials.gov.`,
        path: studyPath(id),
        content: renderStudy(study, await institutions(), similar, catalog),
      }, 200);
    }
    if (path.startsWith("/discover/regional-data/") || path.startsWith(regionalDataApi + "/")) {
      const isApi = path.startsWith(regionalDataApi + "/");
      const id = decode(path.slice((isApi ? regionalDataApi : "/discover/regional-data").length + 1));
      const missing = () => isApi ? json(() => ({ error: "regional_data_not_found" }), 404) : page({ kind: "not-found" }, 404);
      if (!regionalEnabled) return isApi ? json(() => ({ error: "not_found" }), 404) : page({ kind: "not-found" }, 404);
      if (!regionalDataId.test(id)) return missing();
      if ((await timings.measure("regionalRemoval", () => rows(researchDb, "SELECT id FROM regional_data_removals WHERE id=?", id))).length)
        return isApi ? json(() => ({error:"regional_data_removed"}),410) : page({kind:"regional-data-removed"},410);
      const [entry] = await timings.measure("regionalRecord", () =>
        rows<{record:string}>(researchDb, "SELECT record FROM research_visible WHERE kind='regional-data' AND id=?", id));
      if (!entry) return missing();
      const record = await timings.measure("regionalProfile", () => regionalDataRecord(researchDb, regionalListing(id, entry.record)));
      if (isApi) return json(() => ({ regional_data: record }));
      const total = !head && commons && commonsDb && hasRegionalData
        ? await timings.measure("commonsCount", () => regionalCatalogCount(commonsDb, record.id)) : 0;
      return page({kind:"research", title:record.title, summary:record.summary, path:regionalDataPath(id), content:renderRegionalData(record, total), schema:regionalDataSchema(record,origin), breadcrumbs:[["Directory",browsePath],["Datasets",datasetsPath],[record.title,regionalDataPath(id)]]}, 200);
    }
    if (path.startsWith("/discover/dataset/") || path.startsWith(datasetsApi + "/")) {
      const datasetApi = path.startsWith(datasetsApi + "/");
      const segment = path.slice((datasetApi ? datasetsApi : "/discover/dataset").length + 1);
      const id = segment.includes("/") ? "" : decode(segment);
      const missing = () => datasetApi ? json(() => ({ error: "dataset_not_found" }), 404) : page({ kind: "not-found" }, 404);
      if (!datasetId.test(id) || !hasPubs) return missing();
      // While the collection is switched off, every dataset URL is simply absent.
      const [state] = fetched?.dataset ?? await optionalRows<DatasetState>(researchDb, datasetStateSql, id);
      if (state?.enabled !== 1) return missing();
      if (state.removed) return datasetApi ? json(() => ({ error: "dataset_removed" }), 410) : page({ kind: "dataset-removed" }, 410);
      const [entry] = fetched?.records ?? await rows<InstitutionRecord>(researchDb, datasetSql, id);
      if (!entry) return missing();
      const dataset: Dataset = JSON.parse(entry.record);
      if (datasetApi) return json(() => ({ dataset }));
      const subject: Listing = { kind: "dataset", record: dataset };
      // The papers only filter the candidates, so neither read waits for the other.
      const [refs, papers, candidates] = await Promise.all([
        institutions(), datasetPapers(researchDb, dataset), similarCandidates(researchDb, subject),
      ]);
      const similar = pickSimilar(subject, candidates, papers.map((p) => p.id));
      const where = dataset.institutions.map((i) => refs.find((r) => r.id === i)?.name ?? i).join(", ");
      return page({
        kind: "research",
        title: dataset.title,
        summary: `${dataset.summary} ${dataTypeLabel(dataset.data_type, true)} in ${dataset.repository} (${dataset.accessions[0] ?? dataset.id}), ${accessLevels[dataset.access]?.name.toLowerCase() ?? dataset.access} access. ${dataset.label} regional connection: ${where}.`,
        path: datasetPath(id),
        content: renderDataset(dataset, refs, papers, similar, catalog),
        ogType: "article",
        schema: datasetSchema(dataset, papers, refs, origin),
        breadcrumbs: [["Directory", browsePath], ["Datasets", datasetsPath], [dataset.title, datasetPath(id)]],
      }, 200);
    }
    if (path === "/llms.txt") {
      const regionalLinks = hasRegionalData && !head ? await rows<Pick<RegionalData, "id" | "title">>(
        researchDb, "SELECT id,title FROM research_visible WHERE kind='regional-data' ORDER BY title COLLATE NOCASE,id LIMIT 100",
      ) : [];
      return new Response(head ? null : llmsTxt(origin, true, hasPubs, hasDatasets, hasStudies, hasRegionalData) +
        (hasRegionalData ? regionalDataLlms(origin, regionalLinks) : "") +
        (hasRegionalData && commons ? "\n## Dated comparisons\n- [Research questions and evidence files](" + origin + "/api/data/v1/answers)\n- [Graphic answers, publishers and table manifests](" + origin + "/api/data/v1/graphics)\nUse each result’s edition URL to cite the opening comparison. Check periods and scope before comparing figures.\n" : ""), {
        headers: { ...noStore, "content-type": "text/plain; charset=utf-8" },
      });
    }
    if (detail) {
      const id = opening.detail?.id ?? "";
      const missing = () =>
        pubApi ? json(() => ({ error: "publication_not_found" }), 404) : page({ kind: "not-found" }, 404);
      if (!publicationsEnabled) return missing();
      if ((fetched?.removals ?? await timings.measure("publication_removal", () =>
        rows(researchDb, paperRemovalSql, id))).length) {
        return pubApi
          ? json(() => ({ error: "publication_removed" }), 410)
          : page({ kind: "listing-removed" }, 410);
      }
      const [row] = fetched?.records ?? await timings.measure("publication", () =>
        rows<InstitutionRecord>(researchDb, paperSql, id));
      if (!row) return missing();
      const p: Publication = JSON.parse(row.record);
      const institution = p.institutions[0];
      const topic = healthTopic(p.topic) ? facetSlug(p.topic) : "";
      type RecordRow = { record: string };
      // The paper and its alternate ids are one IN list, so each lookup seeks its facet rows; an OR
      // beside the subquery made SQLite read every paper link (1,074 rows against 6 on production).
      const readRelationships = (includePaperLinks: boolean) =>
        batchRows<[{ id: string }, { project_id: string }, RecordRow, RecordRow & { produced: number }, RecordRow]>(
          researchDb,
          [
            [
              "SELECT id FROM research_visible WHERE kind='project' AND id IN (SELECT id FROM research_facets WHERE field='paper' AND value IN (SELECT ? UNION ALL SELECT value FROM research_facets WHERE field='alternate' AND id=?))",
              id, id,
            ],
            includePaperLinks ? [
              "SELECT project_id FROM paper_repository_links WHERE paper_id=? ORDER BY project_id",
              id,
            ] : null,
            [
              "SELECT record FROM research_visible WHERE kind='publication' AND (id IN (?,?) OR (id IN (SELECT id FROM research_facets WHERE field='version' AND value=?) AND id<>?))",
              p.preprint_of ?? "", p.published_as ?? "", id, id,
            ],
            hasDatasets ? [
              "SELECT record, EXISTS (SELECT 1 FROM json_each(CASE WHEN json_type(record, '$.paper_provenance')='array' THEN json_extract(record, '$.paper_provenance') ELSE '[]' END) pp WHERE json_extract(pp.value, '$.relation')='produced' AND (json_extract(pp.value, '$.paper')=? OR json_extract(pp.value, '$.paper') IN (SELECT value FROM research_facets WHERE field='alternate' AND id=?))) produced FROM research_visible WHERE kind='dataset' AND id IN (SELECT id FROM research_facets WHERE field='paper' AND value IN (SELECT ? UNION ALL SELECT value FROM research_facets WHERE field='alternate' AND id=?)) ORDER BY activity DESC,id LIMIT 50",
              id, id, id, id,
            ] : null,
            pubApi || held?.institutions ? null : [institutionRecordsSql],
          ],
        );
      const subject: Listing = { kind: "publication", record: p };
      // Neither read needs the other's result. Related records only filter the candidates below.
      const [[reverse, paperLinks, versions, datasetRows, institutionRecords], candidates] = await Promise.all([
        timings.measure("relationships", () =>
          readRelationships(true).catch((error) => {
            if (!/no such table:\s*paper_repository_links\b/i.test(String(error))) throw error;
            return readRelationships(false);
          }),
        ),
        pubApi ? [] : timings.measure("similar", () => similarCandidates(researchDb, subject)),
      ]);

      const related: Listing[] = [];
      for (const pid of new Set([...p.projects, ...reverse.map((r) => r.id)])) {
        const project = catalog.project(pid, removed);
        if (project) related.push({ kind: "project", record: project });
      }
      // Repositories the paper's text links to. Shown apart from software the paper releases.
      const linkedCode = paperLinks
        .map((r) => catalog.project(r.project_id, removed))
        .filter((project): project is DirectoryProject => !!project && !related.some((i) => i.kind === "project" && i.record.id === project.id))
        .map((record) => ({ kind: "project", record }) as Listing);
      for (const version of versions) related.push({ kind: "publication", record: JSON.parse(version.record) });
      const datasets = datasetRows.map((r) => ({ record: JSON.parse(r.record) as Dataset, produced: !!r.produced }));
      if (pubApi)
        return json(() => ({
          publication: {
            ...p,
            projects: related.filter((i) => i.kind === "project").map((i) => i.record.id),
            linked_projects: linkedCode.map((i) => i.record.id),
            ...(hasDatasets ? { datasets: datasets.map((d) => d.record.id) } : {}),
            preprint_of: versions.some((v) => JSON.parse(v.record).id === p.preprint_of) ? p.preprint_of : null,
            published_as: versions.some((v) => JSON.parse(v.record).id === p.published_as) ? p.published_as : null,
          },
        }));
      const refs = held?.institutions ?? parseInstitutions(institutionRecords);
      if (held) held.institutions = refs;
      const similar = pickSimilar(
        subject,
        candidates,
        [p.preprint_of ?? "", p.published_as ?? "", ...related.map((i) => i.record.id), ...linkedCode.map((i) => i.record.id), ...datasets.map((d) => d.record.id)].filter(Boolean),
      );
      const institutionName = refs.find((r) => r.id === institution)?.name ?? institution;
      const more = institution
        ? {
            heading: topic ? `Recent ${p.topic.toLowerCase()} publications from ${institutionName}` : `Recent publications from ${institutionName}`,
            href: `/discover/institution/${encodeURIComponent(institution)}?kind=publication${topic ? "&topic=" + topic : ""}&sort=activity`,
          }
        : undefined;
      return page(
        {
          kind: "research",
          title: displayTitle(p),
          summary: publicationDescription(p, refs),
          path: pubPath(id),
          content: renderPublication(p, refs, related, more, catalog, linkedCode, similar, datasets.filter((d) => d.produced).map((d) => d.record)),
          ogType: "article",
          meta: citationMeta(p),
          schema: publicationSchema(p, origin),
          breadcrumbs: [
            ["Directory", browsePath],
            ...(healthTopic(p.topic) ? [[p.topic, topicPath(p.topic)] as [string, string]] : []),
            [displayTitle(p), pubPath(id)],
          ],
        },
        200,
      );
    }
    if (path.startsWith("/discover/sitemap/") || decodedPublicPath(path) === "/sitemap.xml") {
      const prefix = "/discover/sitemap/";
      const partSize = 5000;
      const namespace = ' xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
      if (decodedPublicPath(path) === "/sitemap.xml") {
        const collections = [
          ...(hasPubs ? [["publication", ""]] : []),
          ...(hasStudies ? [["study", "studies-"]] : []),
          ...(hasDatasets ? [["dataset", "datasets-"]] : []),
          ...(hasRegionalData ? [["regional-data", "regional-data-"]] : []),
        ];
        const counts = await sitemapCounts(researchDb, collections.map(([kind]) => kind));
        const parts = ["directory", ...collections.flatMap(([kind, stem]) =>
          Array.from({ length: Math.ceil(counts.get(kind)! / partSize) }, (_, i) => stem + (i + 1)))];
        return xml(
          `<sitemapindex${namespace}>${parts.map((p) => `<sitemap><loc>${html(origin + prefix + p + ".xml")}</loc></sitemap>`).join("")}</sitemapindex>`,
        );
      }
      let entries: { loc: string; lastmod?: string }[];
      if (path === prefix + "directory.xml") {
        entries = projectSitemap(catalog, removed, origin);
        if (commons && hasRegionalData) {
          const { graphicSitemap } = await import("../data/commons-editions");
          const { answerSitemap } = await import("../data/commons-answers");
          entries.push(...[...graphicSitemap, ...answerSitemap].map(path => ({ loc: origin + path })));
        }
        if (hasPubs) entries.push({ loc: origin + journalsPath });
        if (hasPubs) {
          // Registry institutions are listed once, at their reference ID.
          const refs = await institutions();
          const legacy = new Set(
            catalog
              .publishedEntities(removed)
              .filter((e) => e.kind === "institution" && institutionFor(refs, e.name))
              .map((e) => origin + entityPath(e)),
          );
          entries = entries.filter((e) => !legacy.has(e.loc));
          const groups = (await summarize(researchDb)).facets;
          entries.push(
            ...(["county", "institution", "topic"] as const).flatMap((field) =>
              groups[field]
                .map((g) => g.value)
                .filter((value) => field !== "topic" || healthTopic(value))
                .sort()
                .map((value) => ({ loc: origin + "/discover/" + field + "/" + encodeURIComponent(value) })),
            ),
          );
        }
      } else {
        const match = /^\/discover\/sitemap\/(studies-|datasets-|regional-data-)?([1-9]\d{0,5})\.xml$/.exec(path);
        const part = match?.[1] === "studies-" ? "study" : match?.[1] === "datasets-" ? "dataset" : match?.[1] === "regional-data-" ? "regional-data" : "publication";
        if (!match || !{ study: hasStudies, dataset: hasDatasets, "regional-data": hasRegionalData, publication: hasPubs }[part]) return page({ kind: "not-found" }, 404);
        const partNumber = Number(match[2]);
        entries = (
          part === "regional-data"
            ? await rows<{ id: string; checked: string | null }>(
                researchDb,
                "SELECT v.id,max(json_extract(v.record,'$.checked'),coalesce(c.checked,'')) checked FROM research_visible v LEFT JOIN regional_data_checks c ON c.id=v.id WHERE v.kind=? ORDER BY v.id LIMIT ? OFFSET ?",
                part,
                partSize,
                (partNumber - 1) * partSize,
              )
            : await sitemapPart(researchDb, part, partSize, partNumber)
        ).map((r) => ({ loc: origin + { study: studyPath, dataset: datasetPath, "regional-data": regionalDataPath, publication: pubPath }[part](r.id), lastmod: r.checked ?? undefined }));
        if (!entries.length) return page({ kind: "not-found" }, 404);
      }
      const seen = new Set<string>();
      return xml(
        `<urlset${namespace}>${entries
          .filter((e) => !seen.has(e.loc) && seen.add(e.loc))
          .map((e) => `<url><loc>${html(e.loc)}</loc>${e.lastmod && /^\d{4}-\d{2}-\d{2}$/.test(e.lastmod) ? `<lastmod>${e.lastmod}</lastmod>` : ""}</url>`)
          .join("")}</urlset>`,
      );
    }
    if (path === "/" && (hasPubs || hasRegionalData)) {
      const [summary, refs, types] = await Promise.all([
        summarize(researchDb), institutions(),
        hasDatasets ? rows<{ value: string; name: string | null; n: number }>(researchDb,
          `SELECT f.value,max(json_extract(v.record,'$.data_type')) name,count(DISTINCT v.group_id) n
           FROM research_facets f CROSS JOIN research_visible v ON v.id=f.id
           WHERE f.field='datatype' AND v.kind='dataset' GROUP BY f.value ORDER BY n DESC,f.value`) : [],
      ]);
      return page(
        {
          kind: "home",
          data: catalog.home(removed, new Date()),
          publications: summary.kinds.publication?.works ?? 0,
          summary,
          names: namesFor(refs, optionsFor(catalog, removed, refs)),
          breakdown: await kindBreakdown(researchDb, summary),
          dataTypes: types.map(({ value, name, n }) => ({ value, n, name: dataTypeLabel(name ?? value.replaceAll("-", " ")) })),
        },
        200,
      );
    }
    if (path === connectionsPath) {
      const figures = hasPubs ? await connectionFigures(researchDb, searchParams) : undefined;
      if (!figures) return page({ kind: "not-found" }, 404);
      const [connectionRefs, bridging] = await Promise.all([
        institutions(), searchParams.has("pair") ? [] : bridgingListings(researchDb, figures.bridge),
      ]);
      const names = namesFor(connectionRefs, optionsFor(catalog, removed, connectionRefs));
      if (searchParams.has("pair")) {
        const pair = await sharedPublications(researchDb, figures, searchParams, names, catalog);
        if (!pair) return page({ kind: "not-found" }, 404);
        return page({
          kind: "research", path, ...pair,
          robots: "noindex, follow",
          breadcrumbs: [["Directory", browsePath], ["Connections", connectionsPath], [pair.title, pair.canonical]],
          schema: { "@type": "CollectionPage", name: pair.title, description: pair.summary, url: origin + pair.canonical },
        }, 200);
      }
      const title = "Connections: research shared across Delaware Valley counties and institutions";
      const summary = "Publications that name more than one of the nine Delaware Valley counties or more than one of the region’s institutions, by pair and by topic.";
      return page(
        {
          kind: "research",
          title,
          summary,
          path,
          content: renderConnections(figures, names, bridging, catalog, searchParams.get("partner")),
          breadcrumbs: [["Directory", browsePath], ["Connections", connectionsPath]],
          schema: { "@type": "WebPage", name: title, description: summary, url: origin + connectionsPath, isPartOf: { "@id": origin + "/#website" } },
        },
        200,
      );
    }
    let refs: Institution[] = [];
    const needsRefs =
      scoped || path === newPath || path === feedPath || combinedApi || pubApi || studyApi || datasetList || regionalList || datasetsLanding || (path === browsePath && (hasPubs || hasRegionalData));
    if (
      needsRefs &&
      (hasPubs || hasRegionalData ||
        (
          await rows(
            researchDb,
            "SELECT name FROM sqlite_master WHERE type='table' AND name='research_institutions'",
          )
        ).length)
    ) {
      refs = await institutions();
    }
    const projectFilters =
      searchParams.get("tools") === "project" ||
      (!searchParams.has("kind") && ["language", "license", "owner", "paper"].some((key) => searchParams.has(key))) ||
      ["tag", "archived", "year", "since"].some((key) =>
        searchParams.has(key),
      ) ||
      searchParams.get("sort") === "stars";
    if (
      path === newPath ||
      path === feedPath ||
      pubApi ||
      studyApi ||
      datasetList || regionalList ||
      (datasetsLanding && (hasDatasets || hasRegionalData)) ||
      combinedApi ||
      (scoped && refs.length > 0) ||
      (path === browsePath && searchParams.has("kind") && !hasPubs) ||
      ((hasPubs || hasRegionalData) &&
        ((path === browsePath && (!projectFilters || searchParams.get("kind") === "publication")) || scoped))
    ) {
      const missingKind = pubApi && !hasPubs ? "publication_not_found"
        : studyApi && !hasStudies ? "study_not_found"
        : regionalList && !hasRegionalData ? "not_found"
        : datasetList && !hasDatasets ? "dataset_not_found" : undefined;
      if (missingKind) {
        await catalogReady;
        return json(() => ({ error: missingKind }), 404);
      }
      let requestOptions: ReturnType<typeof optionsFor> | undefined;
      const readOptions = () => {
        if (requestOptions) return requestOptions;
        const shared = held && sharedOptions.get(held);
        if (shared?.catalog === catalog && shared.refs === refs) return shared.options;
        requestOptions = optionsFor(catalog, removed, refs);
        if (held && source !== "fallback") sharedOptions.set(held, { catalog, refs, options: requestOptions });
        return requestOptions;
      };
      // The page's place in the list is read once and kept out of every link the page builds.
      const cursor = takeCursor(searchParams);
      // The path selects the scope. An old link can repeat or contradict it.
      // Use it once in the actual query and once in the JSON alternate.
      if (scoped) searchParams.delete(scoped[1]);
      const params = new URLSearchParams(searchParams);
      // The project-only fallback shares the HTML software catalog. Keep the
      // mixed JSON endpoint's explicit scope even when no other kind is visible.
      if (combinedApi && !hasPubs && !hasRegionalData && params.get("kind") !== "project") {
        for (const field of [...recordFieldsByKind.project, "paper"]) params.delete(field);
      }
      // "Other science" has no topic feed, and HTML views do not offer it as a topic filter.
      const nonHealth = params.getAll("topic").filter((t) => !healthTopic(t));
      if (nonHealth.length && path === feedPath) {
        await catalogReady;
        return page({ kind: "not-found" }, 404);
      }
      if (nonHealth.length && !api && !pubApi) {
        const kept = params.getAll("topic").filter((t) => healthTopic(t));
        params.delete("topic");
        for (const t of kept) params.append("topic", t);
      }
      if (pubApi) params.set("kind", "publication");
      if (studyApi) params.set("kind", "study");
      if (datasetList) params.set("kind", "dataset");
      if (regionalList) params.set("kind", "regional-data");
      if (path === feedPath) params.set("sort", "added");
      // Pages order by source dates; an old page link ordered by date added reads by the latest
      // date. The JSON listings keep date added as their default order for existing clients.
      else if (!api && params.get("sort") === "added") params.delete("sort");
      else if (api && !params.get("sort") && !params.get("q")) params.set("sort", "added");
      // A landing page is the unfiltered first page. Every other combination is a search result.
      const filtered = [...searchParams.keys()].some((key) => key !== "page");
      const pageNo = Number(searchParams.get("page")) > 1;
      let scope: { field: ScopeField; slug: string; value: string; ref?: Institution } | undefined;
      if (scoped) {
        const field = scoped[1] as ScopeField,
          value = decode(scoped[2]);
        if (field === "topic" && !healthTopic(value)) {
          await catalogReady;
          return page({ kind: "not-found" }, 404);
        }
        const ref = field === "institution" ? institutionFor(refs, value) : undefined;
        params.set(field, ref?.id ?? value);
        scope = { field, slug: ref?.id ?? value, value, ref };
      }
      if (path === feedPath && (hasPubs || hasRegionalData)) {
        const [list] = await Promise.all([researchFeed(researchDb, params, refs), catalogReady]);
        return xml(
          rss(origin, params, list, readOptions()),
          "application/rss+xml",
        );
      }
      // The catalog shows only the visible collections. When only regional records
      // are visible, offer their filters and ordering without requiring a tab.
      if (datasetsLanding && hasRegionalData && !hasDatasets && !params.get("kind")) params.set("kind", "regional-data");
      // Each collection has filters of its own. Changing collection drops the ones that no longer apply.
      if (datasetsLanding) {
        const regionalOnly = params.get("kind") === "regional-data";
        for (const field of regionalOnly ? ["institution", ...datasetFields] : recordFieldsByKind["regional-data"]) params.delete(field);
        if (!regionalOnly && params.get("sort") === "original") params.delete("sort");
      }
      const query = new URLSearchParams(params);
      if (datasetsLanding) {
        const selectedKind = query.get("kind");
        query.set("kind", selectedKind === "dataset" || selectedKind === "regional-data" ? selectedKind : hasRegionalData ? "__datasets" : "dataset");
        if (!query.get("sort") && !query.get("q")) query.set("sort", "activity");
      }
      // What's new lists by activity day, the same dates as the home page's "new or updated this week".
      const today = new Date().toISOString().slice(0, 10);
      const daily = path === newPath && (hasPubs || hasRegionalData) ? await researchByActivity(researchDb, params, refs, today) : undefined;
      let overview: Awaited<ReturnType<typeof rankedOverview>>;
      const landing = !filtered && !pageNo;
      // Stored counts for the header and filters need nothing from the list, so they are read together.
      const showsCounts = hasPubs && !daily && !datasetsLanding && !api && path !== feedPath;
      const stored = showsCounts ? storedScope(params, refs) : undefined;
      const headingSummary = scope && landing
        ? summarize(researchDb, { field: scope.field, value: scope.slug }) : undefined;
      const heading = scope && headingSummary
        ? Promise.all([
            headingSummary,
            scope.field === "institution" ? partners(researchDb, scope.slug) : [],
            scope.field === "topic" && hasRegionalData
              ? headingSummary.then((summary) => summary.kinds["regional-data"]?.works
                  ? relatedRegionalData(researchDb, scope.slug) : undefined)
              : undefined,
          ])
        : undefined;
      const storedSummary = headingSummary
        ?? (stored && !stored.kind ? summarize(researchDb, stored.scope) : undefined);
      const publicationFilters = stored?.kind === "publication" && !stored.scope
        ? timings.measure("figures", () => publicationFigures(researchDb, figureFields.filters))
        : undefined;
      const datasetChoices = datasetsLanding
        ? datasetFacetChoices(researchDb, async () => {
            await catalogReady;
            return namesFor(refs, readOptions());
          }, hasRegionalData, params.get("kind"))
        : undefined;
      // The list is awaited first. If it fails, the page fails with the list's own error.
      heading?.catch(() => undefined);
      storedSummary?.catch(() => undefined);
      publicationFilters?.catch(() => undefined);
      datasetChoices?.catch(() => undefined);
      if (!hasPubs && !hasRegionalData) await catalogReady;
      const result: Results = daily
        ? { items: daily.items, counts: [], page: daily.page, total: 0 }
        : (hasPubs || hasRegionalData)
          ? await timings.measure("results", async () => {
              if (path === browsePath && hasPubs && query.has("q")) {
                overview = await rankedOverview(researchDb, query, refs);
                if (overview) return overview.result;
              }
              return researchQuery(researchDb, query, refs, undefined, api ? undefined : cursor);
            })
          : projectQuery(catalog, removed, params, readOptions(), refs);
      if (pubApi || combinedApi || studyApi || datasetList || regionalList) {
        const publicationIds = result.items.flatMap((i) =>
          i.kind === "publication" ? [i.record.published_as, i.record.preprint_of].filter(Boolean) : [],
        );
        const [versions, regionalRecords] = await Promise.all([
          publicationIds.length
            ? rows<{ id: string }>(
                researchDb,
                "SELECT id FROM research_visible WHERE id IN (SELECT value FROM json_each(?))",
                JSON.stringify(publicationIds),
              )
            : [],
          regionalDataRecords(researchDb, result.items.flatMap(i => i.kind === "regional-data" ? [i.record] : [])),
          catalogReady,
        ]);
        const visibleVersions = new Set(versions.map((row) => row.id));
        const regionalById = new Map(regionalRecords.map(r => [r.id,r]));
        const related = regionalList && result.page === 1 && searchParams.has("q") &&
          [...searchParams.keys()].every(key => ["q", "page", "sort"].includes(key))
          ? (await import("../data/commons-answers")).relatedAnswers(searchParams.get("q"), origin)
          : {};
        const listings = result.items.map((i) =>
          i.kind === "study" ? { kind: i.kind, record: studyListing(i.record, params) } :
          i.kind === "regional-data" ? {kind:i.kind,record:regionalById.get(i.record.id)!} : i.kind === "project"
            ? { kind: i.kind, record: publicProject(i.record) }
            : i.kind === "publication" ? {
                kind: i.kind,
                record: {
                  ...i.record,
                  projects: i.record.projects.filter((id) => catalog.project(id, removed)),
                  preprint_of: visibleVersions.has(i.record.preprint_of ?? "") ? i.record.preprint_of : null,
                  published_as: visibleVersions.has(i.record.published_as ?? "") ? i.record.published_as : null,
                },
              } : i,
        );
        return json(() => ({
          ...(pubApi
            ? { publications: listings.map((i) => i.record) }
            : studyApi ? { studies: listings.map((i) => i.record) } : regionalList ? { regional_data: listings.map((i) => i.record) } : datasetList ? { datasets: listings.map((i) => i.record) } : { listings }),
          ...related,
          page: result.page,
          page_size: 24,
          total: "more" in result && result.more ? result.total : result.counts.reduce((sum, kind) => sum + kind.works, 0),
          record_total: result.total,
          ...("more" in result && result.more ? { total_is_lower_bound: true } : {}),
          total_pages: Math.ceil(result.total / 24),
        }));
      }
      await catalogReady;
      const options = readOptions();
      if (scoped && !result.total && !options[scoped[1] as keyof typeof options].has(params.get(scoped[1])!))
        return page({ kind: "not-found" }, 404);
      if (path === feedPath)
        return xml(
          rss(origin, params, { ...result, hasMore: result.page * 24 < result.total }, options),
          "application/rss+xml",
        );
      const names = namesFor(refs, options);
      const scopeName = scope && (scope.ref?.name ?? options[scope.field].get(scope.value) ??
        (scope.field === "topic" ? names.topic(scope.value) : scope.value)) + (scope.field === "county" ? " County" : "");
      const shortcuts = !head && commons && hasRegionalData && commonsDb
        ? regionalShortcuts(commonsDb, result.items)
        : undefined;
      const now = new Date();
      const feed = daily ? activityFeed(params) : feedUrl(datasetsLanding ? query : params);
      const choices = await datasetChoices;
      const described = describeQuery(
        datasetsLanding ? new URLSearchParams([...params, ["kind", "dataset"]]) : params,
        names, path === newPath, choices?.repositories, hasRegionalData,
      );
      let header: string, title: string, description: string, about: Record<string, unknown> | undefined, aside = "";
      const singleKind = !scope && path === browsePath && !pageNo && searchParams.getAll("kind").length === 1 &&
        [...searchParams.keys()].every((key) => key === "kind" || key === "page") ? searchParams.get("kind") : null;
      const publicationsLanding = singleKind === "publication" && hasPubs;
      let index: { label: string; body: string } | undefined;
      const crumbs: [string, string][] = [["Directory", browsePath]];
      if (datasetsLanding) {
        crumbs.push(["Datasets", datasetsPath]);
        const introduction = hasRegionalData
          ? hasDatasets
            ? "Browse datasets made by Delaware Valley researchers and public datasets about the region."
            : "Browse health-related public datasets about the Delaware Valley."
          : `${kindCounts(result.counts)} from regional research, each with the repository that holds it and how to get access. Newest releases first.`;
        title = landing ? hasRegionalData ? "Delaware Valley datasets" : "Datasets from Delaware Valley research" : described;
        description = landing
          ? hasRegionalData ? introduction : `${kindCounts(result.counts)} connected to the nine-county Delaware Valley, with the repository that holds each one and how to get access.`
          : `${described}. ${resultCount(result) || "No listings"} in The Valley Desk directory of Delaware Valley healthcare research.`;
        header = landing
          ? `<header class="entity-head"><nav class="breadcrumb" aria-label="Breadcrumb"><a href="${browsePath}">Directory</a></nav><h1>Datasets</h1>${commons && hasRegionalData ? `<p class="entity-commons"><a href="${dataCommonsPath}">Data Commons ${icon("arrow")}</a></p>` : ""}</header>`
          : filteredHeader(crumbs, described);
      } else if (scope && scopeName !== undefined) {
        const name = scopeName;
        const county = counties.find((c) => facetSlug(c.name) === scope.slug);
        const place = county ? `${name}, ${county.state === "NJ" ? "New Jersey" : "Pennsylvania"}` : name;
        crumbs.push([name, path]);
        about =
          scope.field === "institution"
            ? organizationSchema(scope.ref, name, origin, refs)
            : scope.field === "county"
              ? { "@type": "AdministrativeArea", name: place, containedInPlace: { "@type": "State", name: county?.state === "NJ" ? "New Jersey" : "Pennsylvania" } }
              : { "@type": "Thing", name };
        title =
          scope.field === "institution"
            ? `${name}: ${hasStudies || hasDatasets ? "healthcare research" : "healthcare publications and research software"}`
            : scope.field === "topic"
              ? `${name} research in the Delaware Valley`
              : `Healthcare research in ${place}`;
        if (heading) {
          const [summary, shared, dataset] = await heading;
          const built = entityHeader({
            ...scope, refs, summary, names, now, feed, commons: commons && hasRegionalData,
            dataset, partners: shared, name: scope.field === "county" ? place : name,
          });
          header = built.header;
          const body = partnerList(shared, names) + built.index;
          if (body) index = { label: scope.field === "county" ? "Institutions, topics and sites"
            : scope.field === "topic" ? "Institutions and counties" : "Partners, topics and sites", body };
          description = built.description;
        } else {
          header = filteredHeader(crumbs, described, true);
          title = described;
          description = `${described}. ${resultCount(result) || "No listings"} in The Valley Desk directory of Delaware Valley healthcare research.`;
        }
      } else if (path === newPath) {
        title = landing ? "What’s new" : `What’s new: ${described}`;
        description = "Healthcare research connected to the Delaware Valley, newest publication, code push, registry update or release first.";
        crumbs.push(["What’s new", newPath]);
        header = daily ? activityHeader(params, feed) : `<header class="entity-head"><h1>What’s new</h1></header>`;
      } else {
        const searchTitle = hasRegionalData ? "Healthcare research and regional data"
          : hasStudies || hasDatasets ? "Healthcare research" : "Publications and research software";
        title = landing
          ? hasRegionalData ? "Search healthcare research and regional data"
            : hasStudies || hasDatasets ? "Search healthcare research" : "Search healthcare publications and research software"
          : described;
        description = landing
          ? `Search ${kindCounts(result.counts)} connected to the nine-county Delaware Valley by title, term, institution, topic or county.`
          : `${described}. ${resultCount(result) || "No listings"} in The Valley Desk directory of Delaware Valley healthcare research.`;
        header = landing
          ? `<header class="entity-head"><h1>${searchTitle}</h1></header>`
          : filteredHeader(crumbs, described);
        if (publicationsLanding) {
          title = "Publications from Delaware Valley healthcare research";
          description = `${kindCounts(result.counts)} connected to the nine-county Delaware Valley. Search by title or term and filter by institution, topic or county.`;
        }
        const sectionName = publicationsLanding ? "Publications" : singleKind === "project" ? "Research software"
          : singleKind === "study" && hasStudies ? "Clinical studies" : "";
        if (sectionName) {
          header = `<header class="entity-head"><nav class="breadcrumb" aria-label="Breadcrumb"><a href="${browsePath}">Directory</a></nav><h1>${sectionName}</h1></header>`;
        }
      }
      const q = params.get("q")?.slice(0, 200).match(/[\p{L}\p{N}]+/gu);
      // Counts beside each filter choice. An unfiltered view, one kind or one institution, topic or
      // county reads them from the stored summaries. Any other view counts its own matches, on its
      // first page and only up to insightCap matches, and then also says who is most active in it.
      const selectedInstitutions = [
        ...(scope?.field === "institution" ? [scope.slug] : []),
        ...params.getAll("institution").filter(Boolean).slice(0, 15).map((value) => institutionFor(refs, value)?.id ?? facetSlug(value)),
      ];
      let counts: FilterCounts | undefined, insight = "";
      if (showsCounts) {
        const tallies = (facets: Record<ScopeField, { value: string; n: number }[]>): FilterCounts =>
          Object.fromEntries((["institution", "topic", "county"] as const).map((field) => [field, new Map(facets[field].map((row) => [row.value, row.n]))]));
        if (storedSummary && stored && !stored.kind) {
          counts = tallies((await storedSummary).facets);
        } else if (publicationFilters) {
          const figures = await publicationFilters;
          if (figures) {
            counts = tallies({ institution: figures.institutions, topic: figures.topics, county: figures.counties });
          }
        } else if (result.page === 1 && result.total > 2 && result.total <= insightCap && !("more" in result && result.more)) {
          const found = overview?.insight ?? await timings.measure("insight", () => matchInsight(researchDb, params, refs));
          if (found) {
            counts = found.counts;
            // A search names who works on its subject, here from every match instead of a sample.
            const strip = !!q?.length && !scope && path === browsePath;
            insight =
              (strip ? groupList(leaders(found.counts, result.total), names, params, true) : "") +
              insightLine(found, names, {
                path,
                params: searchParams,
                chosen: selectedInstitutions,
                thisYear: now.getUTCFullYear(),
                leaders: !strip,
              });
          }
        }
      }
      if (insight) aside = insight;
      // Only the first page of a search shows who works on the subject. A broad search, past the
      // count cap, samples its best matches for that.
      else if (q?.length && !scope && path === browsePath && hasPubs && result.total > 1 && result.page === 1) {
        const groups = overview ? leaders(overview.groups.counts, overview.groups.sampled)
          : await timings.measure("groups", () => activeGroups(researchDb, params, refs));
        aside = groupList(groups, names, params);
      }
      const offset = (result.page - 1) * 24;
      // An institution reached by name or alias names its reference ID as the canonical URL.
      const canonicalPath = scope ? entityHref(scope.field, scope.slug) : path;
      return page(
        {
          kind: "research",
          title,
          summary: description,
          path,
          canonical: landing ? canonicalPath : canonicalPath + "?" + canonicalQuery(searchParams),
          datasetCollections: datasetsLanding ? hasRegionalData ? hasDatasets ? "both" : "regional-data" : "dataset" : undefined,
          robots: landing || publicationsLanding ? undefined : "noindex, follow",
          content: renderResearch({
            header,
            selectedInstitutions: new Set(selectedInstitutions),
            path,
            params,
            data: result,
            catalog,
            options,
            enabled: hasPubs || hasRegionalData,
            publicationsAvailable: hasPubs,
            studiesAvailable: hasStudies,
            datasetsAvailable: hasDatasets,
            regionalDataAvailable: hasRegionalData,
            commons: await shortcuts,
            software: path === browsePath && params.get("kind") === "project" && (hasPubs || hasRegionalData)
              ? { projects: catalog.projects(removed), refs } : undefined,
            scope: scoped?.[1],
            byDate: daily && { days: daily.days, next: daily.next },
            aside,
            counts,
            index,
            ...(choices
              ? {
                  facets: choices.facets,
                  orders: [...dateOrders(query.get("kind")), ["name", "Title A–Z"]] as [string, string][],
                  feed,
                }
              : {}),
          }),
          feed: { title: scopeName !== undefined ? `Additions: ${scopeName}` : datasetsLanding ? "Dataset additions" : "Directory additions", href: feed },
          breadcrumbs: crumbs.length > 1 ? crumbs : undefined,
          schema: {
            "@type": "CollectionPage",
            name: title,
            description,
            url: origin + (landing ? canonicalPath : canonicalPath + "?" + canonicalQuery(searchParams)),
            isPartOf: { "@id": origin + "/#website" },
            ...(about ? { about } : {}),
            mainEntity: {
              "@type": "ItemList",
              numberOfItems: "more" in result && result.more ? result.total : result.counts.reduce((sum, row) => sum + row.works, 0),
              itemListElement: result.items.map((item, i) => ({
                "@type": "ListItem",
                position: offset + i + 1,
                url: origin + listingPath(item),
                name: listingTitle(item),
              })),
            },
          },
        },
        200,
      );
    }
    await catalogReady;
    if (hasPubs && path.startsWith(detailPrefix)) {
      const id = decode(path.slice(detailPrefix.length));
      const project = catalog.project(id, removed);
      if (project) {
        const papers = await rows<{ id: string; title: string }>(
          researchDb,
          "SELECT id,title FROM research_visible WHERE kind='publication' AND (id IN (SELECT id FROM research_facets WHERE field='project' AND value=?) OR id IN (SELECT value FROM research_facets WHERE field='paper' AND id=?) OR id IN (SELECT id FROM research_facets WHERE field='alternate' AND value IN (SELECT value FROM research_facets WHERE field='paper' AND id=?))) ORDER BY title",
          id,
          id,
          id,
        );
        linked = papers.map((p) => ({ title: publicationTitle(p), url: pubPath(p.id) }));
        const known = new Set(papers.map((p) => p.id));
        mentions = (
          await optionalRows<{ id: string; title: string }>(
            researchDb,
            "SELECT id,title FROM research_visible WHERE kind='publication' AND id IN (SELECT paper_id FROM paper_repository_links WHERE project_id=?) ORDER BY title",
            id,
          )
        )
          .filter((p) => !known.has(p.id))
          .map((p) => ({ title: publicationTitle(p), url: pubPath(p.id) }));
        const shown = new Set([...known, ...mentions.map((m) => decodeURIComponent(m.url.slice("/discover/publication/".length)))]);
        research = (await similarListings(researchDb, { kind: "project", record: project }, [...shown], 12))
          .filter((item) => item.kind !== "project")
          .slice(0, 5);
      }
    }
  } catch (error) {
    await catalogReady?.catch(() => undefined);
    reads.unavailable(pageName(path), error);
    return unavailable();
  }

  if (api) {
    if (pathname === apiPath || pathname === apiPath + "/") {
      return json(() => ({ projects: catalog.projects(removed).map(publicProject) }));
    }
    const id = decode(pathname.slice(apiPath.length + 1));
    if (/^[1-9][0-9]{0,19}$/.test(id)) {
      if (removed.has(id)) return json(() => ({ error: "project_removed" }), 410);
      const project = catalog.project(id, removed);
      if (project) return json(() => ({ project: publicProject(project) }));
    }
    return json(() => ({ error: "project_not_found" }), 404);
  }

  const now = new Date();
  if (pathname === "/") return page({ kind: "home", data: catalog.home(removed, now) }, 200);
  if (pathname === browsePath || pathname === browsePath + "/") {
    // This branch is the project-only explorer. Preserve that scope on every
    // form, filter and layout link, including when the final filter is cleared.
    if (hasPubs || hasRegionalData) searchParams.set("tools", "project");
    return page({ kind: "results", data: catalog.list(removed, searchParams, now), noindex: searchParams.size > 0 }, 200);
  }
  if (pathname === "/discover" || pathname === "/discover/") return redirect(browsePath + search);
  if (pathname === methodPath || pathname === methodPath + "/")
    return page({ kind: "methodology", publications: hasPubs, studies: hasStudies, datasets: hasDatasets, regionalData: hasRegionalData }, 200);

  const entityMatch = entityRoute.exec(pathname);
  if (entityMatch) {
    const entity = catalog.entityAt(entityMatch[1], decode(entityMatch[2]), removed);
    return entity
      ? page({ kind: "results", data: catalog.list(removed, searchParams, now, entity) }, 200)
      : page({ kind: "not-found" }, 404);
  }

  const raw = pathname.startsWith(detailPrefix) ? decode(pathname.slice(detailPrefix.length)) : "";
  const id = publicProjectId(raw);
  if (!id) return page({ kind: "not-found" }, 404);
  if (removed.has(id)) return page({ kind: "removed" }, 410);
  const project = catalog.project(id, removed);
  if (!project) return page({ kind: "not-found" }, 404);
  if (raw !== id) return redirect(projectPath(project));
  return page({ kind: "project", project, related: catalog.related(project, removed), linked, mentions, research, now }, 200);
}
