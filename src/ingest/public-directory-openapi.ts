// The public directory JSON API, described once. The OpenAPI document at /api/openapi.json and the
// REST section of /discover/connect are both built from these tables, and
// test/directory-openapi.test.ts fails when a route or query parameter the handler reads is missing.
import { commonsPaths, commonsSchemas } from "./commons-openapi/index";
import { exportHeaders, requiredSourceFields, sourceFields } from "./commons-openapi/shared";
import { graphicCorrectionSchema } from "../data/graphic-correction";
import { counties } from "./public-directory-data";
import { serverVersion } from "../assistant/version";
import { provenanceParameters } from "../data/commons-provenance";

export const openApiPath = "/api/openapi.json";
export const directoryPageSize = 24;

/** CORS for the read-only JSON API. Nothing is credentialed, so any origin may read it. */
export const directoryApiCors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-allow-headers": "accept, content-type",
  "access-control-max-age": "86400",
};
export const directoryPreflight = () =>
  new Response(null, { status: 204, headers: { ...directoryApiCors, "cache-control": "no-store", allow: "GET, HEAD, OPTIONS" } });

type Parameter = {
  name: string;
  description: string;
  schema: Record<string, unknown>;
  repeatable?: boolean;
  kind?: "project" | "publication" | "study" | "regional-data";
};
const dateSchema = { type: "string", pattern: "^\\d{4}(-\\d{2}(-\\d{2})?)?$", examples: ["2026", "2026-11", "2026-11-18"] };
const sourceDates =
  "a paper's publication date, a project's last code push, a study's last registry update, a research dataset's release date or a regional data publisher's last update";
const addedNote = "This is the date a record was added to the directory, not a source date.";
const facet = (name: string, description: string, extra: Record<string, unknown> = {}): Parameter => ({
  name,
  description: description + " Repeat the parameter (up to 15 values) to match any of them; different parameters must all match.",
  schema: { type: "string", maxLength: 180, ...extra },
  repeatable: true,
});

function exactField(kind: NonNullable<Parameter["kind"]>, name: string, description: string, example: string): Parameter {
  return {
    name, kind,
    description: `${description} Matches one complete value, ignoring ASCII case. On /listings this applies only with kind=${kind}.`,
    schema: { type: "string", examples: [example] },
  };
}

/** Query parameters of the list routes, in the order the connect page lists them. */
export const directoryQueryParameters: Parameter[] = [
  { name: "q", description: "Words to match in titles, topics, institutions and keywords. With q and no sort, results are ordered by relevance and counts stop at 2,000 (total_is_lower_bound).", schema: { type: "string", maxLength: 200 } },
  { name: "kind", description: "Listing kind. Only /api/directory/listings reads it; each other list route has a fixed kind.", schema: { type: "string", enum: ["project", "publication", "study", "dataset", "regional-data"] } },
  facet("institution", "Institution id or name, for example upenn or \"Drexel University\"."),
  facet("topic", "Topic name or slug, for example \"Medical imaging\" or medical-imaging."),
  facet("county", "One of the nine Delaware Valley counties, as a name or slug.", { examples: counties.map((county) => county.name.toLowerCase()) }),
  facet("label", "Regional evidence label of a research listing.", { enum: ["Verified", "Listed"] }),
  facet("access", "Access level of a research dataset or regional data resource.", { enum: ["open", "registration", "controlled"] }),
  facet("datatype", "Data type of a research dataset, for example sequencing or imaging."),
  facet("repository", "Repository holding a research dataset, for example GEO or Zenodo."),
  exactField("project", "language", "Primary programming language. Encode plus signs in C++ as %2B.", "Python"),
  exactField("project", "license", "Software license as recorded by the project.", "MIT"),
  exactField("project", "owner", "GitHub account that owns the repository.", "pennmem"),
  {
    name: "paper", kind: "project",
    description: "Set to 1 for software with a linked paper. On /listings this applies only with kind=project.",
    schema: { type: "string", enum: ["1"] },
  },
  exactField("publication", "type", "Paper type: article, review, clinical-trial-report, editorial, case-report, letter, conference-abstract, preprint, dataset-paper or other.", "review"),
  exactField("study", "status", "Overall registry status. Local site availability can differ.", "RECRUITING"),
  {
    name: "local_recruiting", kind: "study",
    description: "Set to 1 for a Delaware Valley site marked recruiting. The same site must match any site text and selected county. Independent of overall status. On /listings this applies only with kind=study.",
    schema: { type: "string", enum: ["1"] },
  },
  {
    name: "site", kind: "study",
    description: "Substring of a local study facility name, city or ZIP code, ignoring ASCII case. When county is supplied, the same site must be in one of the selected counties. A match does not confirm availability. On /listings this applies only with kind=study.",
    schema: { type: "string", maxLength: 120, examples: ["Camden", "19104"] },
  },
  exactField("regional-data", "publisher", "Name of the organization publishing the regional dataset.", "Example agency"),
  exactField("regional-data", "granularity", "Geographic detail as recorded by the dataset.", "County"),
  exactField("regional-data", "time_span", "Dataset coverage period as recorded. Use date_from and date_to for publisher update dates.", "2020/2025"),
  { name: "date_from", description: `Earliest source date, inclusive: ${sourceDates}. Records without a source date are left out. YYYY, YYYY-MM or YYYY-MM-DD.`, schema: dateSchema },
  { name: "date_to", description: `Latest source date, inclusive: ${sourceDates}. Records without a source date are left out. YYYY, YYYY-MM or YYYY-MM-DD.`, schema: dateSchema },
  { name: "added_from", description: `Earliest date added to the directory, inclusive. ${addedNote} Prefer date_from and sort=activity to find recent work. YYYY, YYYY-MM or YYYY-MM-DD.`, schema: dateSchema },
  { name: "added_to", description: `Latest date added to the directory, inclusive. ${addedNote} YYYY, YYYY-MM or YYYY-MM-DD.`, schema: dateSchema },
  {
    name: "sort",
    description:
      "activity (recommended): latest source date first. original: first source date (publication, GitHub creation, first registry posting or release) first. name: title A to Z. added: newest additions to the directory first, by the date added rather than a source date. Without sort, a request with q is ordered by relevance and one without q by added, kept for existing clients.",
    schema: { type: "string", enum: ["activity", "original", "name", "added", "relevance"] },
  },
  { name: "page", description: `1-based page number. Every page holds up to ${directoryPageSize} records; the page size is fixed.`, schema: { type: "integer", minimum: 1 } },
];

type Route = { path: string; summary: string; key: string; schema: string; list: boolean; parameters: boolean; kind?: string; idExample?: string };
/** Every JSON route under /api/directory. A list route with parameters reads the table above. */
export const directoryApiRoutes: Route[] = [
  { path: "/api/directory/listings", summary: "Search every kind of listing", key: "listings", schema: "Listing", list: true, parameters: true },
  { path: "/api/directory/projects", summary: "The full public software project catalog (no paging or filters)", key: "projects", schema: "Project", list: true, parameters: false },
  { path: "/api/directory/projects/{id}", summary: "One software project by GitHub repository id", key: "project", schema: "Project", list: false, parameters: false, idExample: "617168725" },
  { path: "/api/directory/publications", summary: "Search publications", key: "publications", schema: "Publication", list: true, parameters: true, kind: "publication" },
  { path: "/api/directory/publications/{id}", summary: "One publication by percent-encoded directory id", key: "publication", schema: "Publication", list: false, parameters: false, idExample: "doi:10.1001/jama.2025.10250" },
  { path: "/api/directory/studies", summary: "Search clinical studies", key: "studies", schema: "ClinicalStudy", list: true, parameters: true, kind: "study" },
  { path: "/api/directory/studies/{id}", summary: "One clinical study by NCT number", key: "study", schema: "ClinicalStudy", list: false, parameters: false, idExample: "NCT00000113" },
  { path: "/api/directory/datasets", summary: "Search research datasets", key: "datasets", schema: "Dataset", list: true, parameters: true, kind: "dataset" },
  { path: "/api/directory/datasets/{id}", summary: "One research dataset by percent-encoded directory id", key: "dataset", schema: "Dataset", list: false, parameters: false, idExample: "geo:GSE100" },
  { path: "/api/directory/regional-data", summary: "Search regional public data resources", key: "regional_data", schema: "RegionalData", list: true, parameters: true, kind: "regional-data" },
  { path: "/api/directory/regional-data/{id}", summary: "One regional public data resource by percent-encoded directory id", key: "regional_data", schema: "RegionalData", list: false, parameters: false, idExample: "regional:example" },
];

const ref = (name: string) => ({ $ref: "#/components/schemas/" + name });
const strings = { type: "array", items: { type: "string" } };
const nullable = (type: string) => ({ type: [type, "null"] });
const sourceDate = (description: string) => ({ ...nullable("string"), description: "Source date: " + description });
const studyDate = { type: ["object", "null"], description: "Registry date and whether it is actual or estimated.", properties: { date: { type: "string" }, type: nullable("string") } };
const linkedPaper = { type: "object", properties: { id: { type: "string" }, title: { type: "string" } } };
const added = { type: "string", description: addedNote };
const record = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required, additionalProperties: true });
const evidence = {
  label: { type: "string", enum: ["Verified", "Listed"], description: "Strength of the regional evidence." },
  connection: { type: "string", description: "The observed regional connection, as recorded." },
  source: { type: "string", description: "URL of the source for the regional connection." },
  institutions: { ...strings, description: "Institution ids." },
  counties: strings,
  checked: { type: "string", description: "When the source was last checked." },
};

const schemas = {
  Error: record({
    error: { type: "string", description: "A code such as directory_unavailable, publication_not_found or publication_removed." },
    message: { type: "string", description: "Details such as the rejected filter, when available." },
  }, ["error"]),
  Page: {
    type: "object",
    description: "Fields carried by paginated lists. The unpaginated projects catalog omits them.",
    properties: {
      page: { type: "integer" },
      page_size: { type: "integer", const: directoryPageSize },
      total: { type: "integer", description: "Matching works when counted in full. Versions of one paper count once. For capped searches this is a record threshold and cannot establish the number of distinct works." },
      record_total: { type: "integer", description: "Matching records." },
      total_is_lower_bound: { type: "boolean", description: "True for a capped text search. Counts stop at 2,000 matching records. Where supported, use sort=activity for a complete count." },
      total_pages: { type: "integer", description: "Last available page. Stop here even if the page is full. Higher page numbers repeat the final page." },
    },
    required: ["page", "page_size", "total", "record_total", "total_pages"],
  },
  Project: record(
    {
      id: { type: "string", description: "GitHub repository id." },
      name: { type: "string" },
      code: { type: "string", description: "Repository URL." },
      purpose: { type: "string" },
      topic: { type: "string" },
      language: nullable("string"),
      license: nullable("string"),
      license_note: { ...nullable("string"), description: "Where the license was read, or that the repository states none." },
      institution: nullable("string"),
      county: nullable("string"),
      ...evidence,
      connection: { ...evidence.connection, ...nullable("string") },
      description: nullable("string"),
      owner: record({ login: { type: "string" }, name: nullable("string"), kind: { type: "string", enum: ["organization", "user"] } }, ["login"]),
      lab: nullable("string"),
      homepage: { type: "string" },
      stars: nullable("integer"),
      archived: nullable("boolean"),
      topics: { anyOf: [strings, { type: "null" }] },
      paper: { type: "string", description: "Source paper URL." },
      papers: { type: "array", items: record({
        title: nullable("string"), url: { type: "string" }, doi: nullable("string"), year: nullable("integer"), venue: nullable("string"),
      }, []) },
      pushed: sourceDate("last code push."),
      created: sourceDate("GitHub creation."),
      updated: sourceDate("repository update."),
      checked: { ...evidence.checked, ...nullable("string") },
      added: { ...added, ...nullable("string") },
    },
    ["id", "name", "code"],
  ),
  Publication: record(
    {
      id: { type: "string" },
      title: { type: "string" },
      type: { type: "string" },
      venue: nullable("string"),
      published: sourceDate("when the paper appeared."),
      doi: nullable("string"), pmid: nullable("string"), pmcid: nullable("string"), arxiv: nullable("string"),
      open_access: { type: ["object", "null"], properties: {
        status: nullable("string"), license: nullable("string"), url: nullable("string"),
      } },
      preprint_of: { ...nullable("string"), description: "Directory ID of the visible preprint linked to this paper." },
      published_as: { ...nullable("string"), description: "Directory ID of the visible publication linked to this preprint." },
      authors: { type: "array", items: { type: "object", properties: {
        name: { type: "string" }, orcid: nullable("string"), regional: { type: "boolean" },
        institutions: { ...strings, description: "Directory institutions named in this author's own affiliations." } } } },
      author_count: { type: "integer", description: "Total byline size. Up to 200 authors are listed in full." },
      topic: { type: "string" },
      terms: { ...strings, description: "MeSH headings assigned by the National Library of Medicine." },
      major_terms: { ...strings, description: "Headings marked as main subjects." },
      keywords: { ...strings, description: "Author keywords that do not repeat a heading." },
      indexing: { type: "string", enum: ["awaiting", "not indexed"], description: "Why a PubMed paper has no headings." },
      issn_l: { type: "string", description: "Linking ISSN of the journal." },
      funders: strings,
      citations: { type: "object", properties: { count: { type: "integer" }, source: { type: "string" }, checked: { type: "string", format: "date" } } },
      cites: { type: "array", items: linkedPaper, description: "Directory papers in the reference list." },
      cited_here: { type: "object", properties: { count: { type: "integer" }, papers: { type: "array", items: linkedPaper } }, description: "Directory papers citing this one, newest first, up to 30." },
      notices: { type: "array", items: { type: "object", properties: { type: { type: "string" }, url: { type: "string" } } }, description: "Corrections, retractions and other notices." },
      ...evidence,
      url: { type: "string", description: "Publisher URL." },
      projects: { ...strings, description: "Software project ids the paper releases." },
      linked_projects: { ...strings, description: "Publication detail only. Additional repository IDs linked in the text, excluding released software." },
      datasets: { ...strings, description: "Publication detail when datasets are enabled. Up to 50 dataset IDs. Check each dataset's paper_provenance for the relation." },
      retracted: { type: "boolean" },
      added,
    },
    ["id", "title", "label"],
  ),
  ClinicalStudySite: { type: "object", properties: {
    facility: { type: "string", description: "Public site label. Person, placeholder and ambiguous legacy labels are withheld. Raw facility text is no longer returned." }, city: { type: "string" }, state: { type: "string" },
    zip: { type: "string" }, county: { type: "string" }, status: { ...nullable("string"), description: "Status at this site in the checked registry record. Null means unavailable. No separate site verification date is collected." },
    kind: { type: "string", enum: ["placeholder", "person", "office"], description: "Present only when the registry named a placeholder, a person or an office. Absent for a named site." },
    display_name: { type: "string", description: "Same public label as facility." },
  } },
  ClinicalStudy: record(
    {
      id: { type: "string", description: "NCT number." },
      title: { type: "string" },
      type: { type: "string" },
      status: { type: "string", description: "Overall registry status for the study." },
      phases: { ...strings, description: "Study phases reported by the registry." },
      first_posted: sourceDate("first registry posting."),
      last_updated: sourceDate("latest registry update for the entire record. Neither this date nor checked verifies local availability."),
      conditions: strings,
      sites: { type: "array", items: ref("ClinicalStudySite") },
      matching_sites: { type: "array", description: "On filtered study lists, the subset of sites matching county, site and local_recruiting together. The full sites list is retained.",
        items: ref("ClinicalStudySite") },
      sponsor: { type: "object", description: "Lead sponsor.", properties: { name: { type: "string" }, class: { type: "string" } } },
      enrollment: { type: ["object", "null"], properties: { count: { type: "integer" }, type: nullable("string") } },
      sites_total: { type: "integer", description: "Registry sites in all countries. The sites list holds the Delaware Valley sites." },
      countries_total: { type: "integer", description: "Countries with a registry site." },
      topic: { type: ["string", "null"], description: "Topic assigned by rule mesh-v1 from the standard condition headings; see topic_assigned_by." },
      topic_assigned_by: { type: ["string", "null"] },
      collaborators: { type: "array", items: { type: "object", properties: { name: { type: "string" }, class: { type: "string" } } } },
      age: { type: "object", properties: { min: nullable("string"), max: nullable("string"), min_years: { type: ["number", "null"] }, max_years: { type: ["number", "null"] }, groups: strings } },
      sex: nullable("string"),
      healthy_volunteers: { type: ["boolean", "null"] },
      interventions: { type: "array", items: { type: "object", properties: { type: { type: "string" }, name: { type: "string" } } } },
      design: { type: "object", additionalProperties: { type: "string" } },
      start: studyDate, primary_completion: studyDate, completion: studyDate,
      why_stopped: nullable("string"),
      has_results: { type: "boolean", description: "Results are posted in the registry." },
      conditions_mesh: strings,
      primary_outcomes: { ...strings, description: "The first three primary outcome measures." },
      lead_regional: { type: ["object", "null"], description: "Delaware Valley institutions matched to the lead sponsor." },
      stale_recruiting: { type: "boolean", description: "Marked recruiting but not updated in the registry for over a year." },
      ...evidence,
      url: { type: "string", description: "ClinicalTrials.gov URL." },
      added,
    },
    ["id", "title", "label"],
  ),
  Dataset: record(
    {
      id: { type: "string" },
      title: { type: "string" },
      summary: { type: "string" },
      data_type: { type: "string" },
      access: { type: "string", enum: ["open", "registration", "controlled"] },
      repository: { type: "string" },
      accessions: strings,
      url: { type: "string", description: "Repository URL." },
      released: sourceDate("release by the repository."),
      registered: { type: "string", format: "date", description: "Source registration date when a release date is unavailable." },
      topic: { type: "string" },
      size: nullable("string"), format: nullable("string"), license: nullable("string"),
      papers: { ...strings, description: "Publication identifiers, which can include alternate identifiers for the same paper." },
      paper_provenance: {
        type: "array", description: "Check the recorded relation before attributing a dataset to a paper.",
        items: record({ paper: { type: "string" }, relation: { type: "string", enum: ["produced", "linked"] } }, ["paper", "relation"]),
      },
      ...evidence,
      added,
    },
    ["id", "title", "label"],
  ),
  RegionalData: record(
    {
      id: { type: "string" },
      title: { type: "string" },
      summary: { type: "string" },
      publisher: { type: "string" },
      portal: { type: "string" },
      url: { type: "string", description: "The publisher's resource URL." },
      topic: { type: "string" },
      counties: strings,
      granularity: nullable("string"),
      time_span: nullable("string"),
      update_cadence: nullable("string"),
      access: { type: "string", enum: ["open", "registration", "controlled"] },
      license: nullable("string"),
      formats: { anyOf: [strings, { type: "null" }] },
      api: { anyOf: [{ type: "object", properties: { url: { type: "string" }, type: { type: "string" } } }, { type: "null" }] },
      how_to_use: { type: "object", properties: { step: { type: "string" }, url: { type: "string" }, caveats: strings, citation: { type: "string" } } },
      publisher_updated: sourceDate("the publisher's own last update."),
      publisher_created: sourceDate("the publisher's first publication of the dataset."),
      profile: {
        type: "object",
        description: "What the dataset contains, read from the publisher's own metadata. Lists carry the summary; the single-record route adds fields, sample, queries and note.",
        properties: {
          checked: nullable("string"),
          platform: { anyOf: [{ type: "string", enum: ["socrata", "arcgis", "carto", "ckan", "census", "csv", "document"] }, { type: "null" }] },
          period: { anyOf: [{ type: "object", properties: { start: { type: "string" }, end: { type: "string" } }, description: "The period the rows cover, as a year or date." }, { type: "null" }] },
          row_count: { anyOf: [{ type: "integer" }, { type: "null" }], description: "Rows in the full dataset." },
          regional_row_count: { anyOf: [{ type: "integer" }, { type: "null" }], description: "Rows in the nine-county region." },
          field_count: { type: "integer" },
          fields: { type: "array", items: { type: "object", properties: { name: { type: "string" }, label: { type: "string" }, type: { type: "string" }, description: { type: "string" } }, required: ["name", "type"] } },
          sample: { anyOf: [{ type: "string", description: "Five in-region rows, checked to return data when profiled." }, { type: "null" }] },
          queries: { ...strings, description: "The full in-region query or download; one per state where the source needs it." },
          note: nullable("string"),
        },
      },
      checked: { type: "string", description: "Latest successful source availability check." },
      metadata_reviewed: { type: "string" },
      papers: { type: "array", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" } } } },
      added,
    },
    ["id", "title", "publisher", "url"],
  ),
  Listing: {
    type: "object",
    description: "A kind-tagged record.",
    oneOf: [
      ["project", "Project"],
      ["publication", "Publication"],
      ["study", "ClinicalStudy"],
      ["dataset", "Dataset"],
      ["regional-data", "RegionalData"],
    ].map(([kind, schema]) => ({ type: "object", properties: { kind: { const: kind }, record: ref(schema) }, required: ["kind", "record"] })),
  },
};

const json = (schema: unknown) => ({ "application/json": { schema } });
const corsHeader = { "Access-Control-Allow-Origin": { description: "Always *.", schema: { type: "string", const: "*" } } };
const failure = (description: string) => ({ description, headers: corsHeader, content: json(ref("Error")) });
const directoryUnavailable = (description: string) => ({
  ...failure(description),
  headers: {
    ...corsHeader,
    "Retry-After": {
      description: "When present, wait at least this many seconds before retrying the same request.",
      schema: { type: "integer", minimum: 1 },
    },
  },
});

function operation(route: Route) {
  const parameters = [
    ...(route.path.endsWith("/{id}")
      ? [{ name: "id", in: "path", required: true, description: "Percent-encoded directory id.", schema: { type: "string" }, example: route.idExample }]
      : []),
    ...(route.parameters
      ? directoryQueryParameters
          .filter((parameter) => !route.kind || (parameter.name !== "kind" && (!parameter.kind || parameter.kind === route.kind)))
          .map(({ name, description, schema, repeatable }) => ({
            name,
            in: "query",
            description,
            schema: repeatable ? { type: "array", items: schema, maxItems: 15 } : schema,
            ...(repeatable ? { style: "form", explode: true } : {}),
          }))
      : []),
  ];
  const body = route.list
    ? route.parameters
      ? { allOf: [ref("Page"), { type: "object", properties: {
          [route.key]: { type: "array", items: ref(route.schema) },
          ...(route.kind === "regional-data" && { related_editions: ref("RelatedEditions") }),
        }, required: [route.key] }] }
      : { type: "object", properties: { [route.key]: { type: "array", items: ref(route.schema) } }, required: [route.key] }
    : { type: "object", properties: { [route.key]: ref(route.schema) }, required: [route.key] };
  return {
    get: {
      operationId: route.path.replace(/^\/api\/directory\//, "").replace(/\/\{id\}$/, "-by-id").replace(/[^a-z]+(.)/g, (_, c: string) => c.toUpperCase()),
      summary: route.summary,
      parameters,
      responses: {
        200: { description: "The records.", headers: corsHeader, content: json(body) },
        ...(route.list ? {} : { 404: failure("No visible record has this id."), 410: failure("The record was removed from the directory.") }),
        ...(route.kind && route.list ? { 404: failure("This kind is not published.") } : {}),
        503: directoryUnavailable("Removal records or the index could not be read, so no records are returned."),
      },
    },
  };
}

/** The Commons provenance route: where a value came from, how it was made and what it supports. */
const provenanceOperation = {
  get: {
    operationId: "dataProvenance",
    summary: "Trace a Data Commons value or measure: release, native source row, transformation, limits, earlier versions and valid comparisons",
    parameters: provenanceParameters.map(({ name, description, example }) => ({
      name, in: "query", description, schema: { type: "string" },
      ...(name === "period" ? { allowEmptyValue: true } : {}), ...(example ? { example } : {}),
    })),
    responses: {
      200: { description: "Provenance for the measure, value or dataset.", headers: corsHeader, content: json(ref("CommonsProvenance")) },
      400: failure("A parameter is unknown or malformed."),
      404: failure("No measure or dataset with that ID."),
      429: failure("Too many requests. Wait a minute before trying again."),
      503: failure("The data commons could not answer."),
    },
  },
};

// These collections have their own response shapes and visibility rules. Keep the
// directory listing filters and fixed page size off these operations.
const textField = { type: "string" };
const uri = { ...textField, format: "uri" };
const listOf = (items: unknown) => ({ type: "array", items });
const fields = (properties: Record<string, unknown>) => record(properties, Object.keys(properties));
const link = fields({ name: textField, url: uri });
const editionLinks = { id: textField, edition: textField, url: uri, api: uri };
const searchKinds = ["hospital", "price-file", "county", "340b-entity", "drug", "code", "dataset"];
const provenanceLink = { ...uri, description: "Dataset source, release and attribution." };
const commonsMatch = (extra: Record<string, unknown>) => ({
  ...record({ kind: textField, id: textField, href: uri, provenance: provenanceLink, ...extra },
    ["kind", "id", "href", ...Object.keys(extra)]),
  if: { properties: { kind: { const: "dataset" } } }, then: { required: ["provenance"] },
});
const discoverySchemas = {
  RelatedEditions: {
    ...listOf(fields({ ...editionLinks, question: textField, scope: textField, table: link })), maxItems: 3,
    description: "Optional suggestions for an unfiltered keyword search, on the first page only. Independent of dataset and record counts. Follow table.url for a small CSV. Check its population, period and missing cells before comparing.",
  },
  CommonsSearch: record({
    q: textField, note: nullable("string"), related_editions: ref("RelatedEditions"),
    results: listOf(commonsMatch({ name: textField, county_fips: nullable("string"), county: nullable("string") })),
  }, ["q", "note", "results"]),
  CommonsResolution: fields({ id: textField, matches: listOf(commonsMatch({})) }),
  CommonsDatasets: fields({ datasets: listOf(fields({
    id: textField, title: textField, publisher: textField, source_url: uri, license: nullable("string"),
    citation: textField, notice: textField, kind: { ...textField, enum: ["observations", "places"] },
    loaded: textField, source_updated: nullable("string"), row_count: { type: "integer" }, page: uri, provenance: provenanceLink,
  })) }),
};
const study = schemas.ClinicalStudy.properties;
const journalModes = ["journals", "shelves", "topics", "words", "between", "groups", "bylines", "books"];
const journalPaper = record({
  id: textField, title: textField, published: textField, venue: nullable("string"), topic: textField,
  authors: nullable("integer"), roots: { ...textField, description: "JSON array of institution family IDs." },
  detail: textField, byline: { ...nullable("string"), description: "Stored author array encoded as JSON in bylines mode." },
}, ["id", "title"]);
const comparisonSchemas = {
  GraphicEdition: record({
    ...editionLinks, title: textField, topic: textField, opening_answer: textField,
    scope: textField, source: link, data: uri, manifest: uri, citation: textField,
    correction: graphicCorrectionSchema,
  }, [...Object.keys(editionLinks), "title", "topic", "opening_answer", "scope", "source", "data", "manifest", "citation"]),
  GraphicCatalog: fields({
    name: textField, edition: textField, url: uri, total: { type: "integer" },
    how_to_read: textField, graphics: listOf(ref("GraphicEdition")),
  }),
  AnswerEdition: fields({ ...editionLinks, scope: textField, source: link, question: textField, answer: textField, files: listOf(link) }),
  AnswerCatalog: fields({
    name: textField, url: uri, questions: listOf(fields({
      id: textField, question: textField, url: uri, latest: uri, editions: listOf(ref("AnswerEdition")),
    })),
  }),
  RecruitingStudies: fields({ studies: listOf(record({
    id: textField, title: textField, first_posted: study.first_posted, last_updated: study.last_updated,
    checked: textField, sites: study.sites, status: textField,
  }, ["id", "status", "first_posted", "checked"])) }),
  StudyCohorts: fields({
    dictionary: strings,
    studies: listOf({
      type: "array", minItems: 5, maxItems: 5,
      description: "Registry ID, first posted, checked, zero-based condition indices in dictionary, then registry status. Status is null outside the 2010–2019 interventional and observational cohort.",
      prefixItems: [textField, nullable("string"), nullable("string"), listOf({ type: "integer", minimum: 0 }), nullable("string")],
    }),
  }),
  JournalReport: fields({
    mode: { ...textField, enum: journalModes }, choices: { type: "object" }, day: textField,
    inputs: listOf(record({ key: textField, label: textField, options: { type: "object" } }, ["key", "label"])),
    scope: textField, lead: textField, note: textField, selection: textField, names: { type: "object" },
    marks: listOf(record({
      name: textField, a: { type: "number" }, b: { type: "number" }, text: textField, url: textField, key: textField,
      sharedPapers: { type: "integer", minimum: 0, description: "In journals mode, works shared with the selected institution under the active subject filter. Omitted for the selected institution itself and when none is selected." },
    }, ["name", "a", "text"])),
    papers: listOf(journalPaper), endpoints: listOf(journalPaper), total: { type: "integer" }, page: { type: "integer" },
  }),
};

const segment = (name: string, example: string, description: string) =>
  ({ name, in: "path", required: true, schema: textField, example, description });
const query = (name: string, description: string, schema: object = textField) => ({ name, in: "query", description, schema });
// Keep the Commons query contract independent of the Worker’s database and page modules.
const integer = { type: "integer", minimum: 0 };
const pageCounts = { total: integer, from: integer, size: integer };
const observationPage = { from: { ...integer, default: 0, maximum: 50000 }, size: { ...integer, default: 100, maximum: 1000 } };
const formats = { ...textField, enum: ["json", "csv"] };
const lists = { oneOf: [textField, strings], description: "Comma-separated names or an array." };
const atom = { type: ["string", "number"] };
const filterObject = (properties: Record<string, unknown>) => ({ ...fields(properties), additionalProperties: false });
const predicate = (operators: string[], value: object) =>
  filterObject({ op: { ...textField, enum: operators }, content: filterObject({ field: textField, value }) });
const facetNote = "JSON includes the 50 largest groups per field for up to 10,000 matches. Counts can sum to less than total for fields listed in facets_truncated.";
const context = {
  measure_id: textField, geo_id: textField, period: textField, sex: textField, race: textField, age: textField,
  other: textField, unit: textField, marks: textField, value_status: textField, provenance: uri,
};
const uncertaintyFields = {
  kind: { const: "confidence_interval" },
  level_percent: { type: "number", description: "Confidence level expressed as a percentage, e.g. 95." },
  method_url: uri,
};
const measureFields = {
  id: textField, dataset_id: textField, dataset_title: textField, label: textField, unit: textField, topic: textField,
  topic_group: textField, source_field: textField, geo_types: strings, period_start: nullable("string"), period_end: nullable("string"), n: integer,
};
const observationSchemas = {
  CommonsMeasures: fields({ ...pageCounts, measures: listOf(record({
    ...measureFields, uncertainty: fields(uncertaintyFields),
  }, Object.keys(measureFields))) }),
  ObservationFilter: {
    description: "Require = or in on measure_id or dataset_id, alone or directly inside the outer and. See /api/data/v1/_mapping for fields and limits.",
    oneOf: [
      filterObject({ op: { ...textField, enum: ["and", "or"] }, content: { ...listOf(ref("ObservationFilter")), minItems: 1 } }),
      predicate(["=", "!=", "<", "<=", ">", ">="], atom),
      predicate(["in", "exclude"], { ...listOf(atom), minItems: 1, maxItems: 300 }),
      predicate(["is", "not"], { const: "missing" }),
    ],
  },
  ObservationQuery: {
    description: "Use fields to select columns, sort for field:asc or field:desc terms, and facets for counts by field. The JSON body is limited to 32,768 characters.",
    ...record({ filters: ref("ObservationFilter"), fields: lists, sort: lists, facets: { ...lists, description: "Comma-separated fields or an array. " + facetNote }, ...observationPage, format: formats }, ["filters"]),
    additionalProperties: false,
  },
  CommonsObservations: record({
    ...pageCounts, total_is_lower_bound: { const: true, description: "More than 10,000 matches. The total is capped and facets are skipped." },
    observations: listOf(record({
      ...context, dataset_id: textField, measure: textField, topic: textField, geo_name: textField, geo_type: textField,
      geo_code: textField, county: nullable("string"), county_fips: nullable("string"), fiscal_end_year: nullable("string"),
      value: nullable("number"), low: nullable("number"), high: nullable("number"), suppressed: { type: "integer" },
      health_service_area: { ...nullable("string"), description: "Default columns for NJ emergency department activity. Several counties select one area. Count each area once per measure and period." },
    }, ["dataset_id"])),
    observation_context: listOf(fields({ index: integer, ...context })),
    sources: listOf(record({
      ...sourceFields,
      uncertainty: {
        ...fields({ ...uncertaintyFields, measure_ids: strings }),
        description: "Meaning of low and high when reported, only for the named measures on this page. Join by dataset_id and measure_id. For projections use observation_context for the measure ID. Other ranges can have different meanings.",
      },
    }, requiredSourceFields)),
    selection: ref("ObservationQuery"), page_api: uri, detail_api: uri, post_api: uri, post_body: ref("ObservationQuery"),
    facets: { type: "object", description: facetNote, additionalProperties: { ...listOf(fields({ key: {}, n: integer })), maxItems: 50 } },
    facets_truncated: { ...strings, description: "Fields with more groups than shown. Omitted when no groups were truncated." },
    facets_skipped: textField,
  }, ["total", "from", "size", "observations", "sources", "selection"]),
};
const observationResponses = {
  200: {
    description: "Full JSON rows include provenance. With fields, match observation_context by zero-based index. Replay page_api or open detail_api for all columns. For long URLs send post_body to post_api. CSV has no context array.",
    headers: { ...corsHeader, ...exportHeaders }, content: { ...json(ref("CommonsObservations")), "text/csv": { schema: textField } },
  },
  400: failure("Invalid query. Use /api/data/v1/provenance for flat value selectors and release lookups."),
  429: failure("Too many queries. Retry in one minute."),
  503: failure("The Data Commons is temporarily unavailable."),
};
const condition = (field: string, value: string | string[]) => ({ op: Array.isArray(value) ? "in" : "=", content: { field, value } });
const observationPaths = {
  "/api/data/v1/measures": { get: {
    operationId: "listCommonsMeasures", summary: "Find measure IDs, units and period bounds. Check actual county coverage in observations.",
    parameters: [
      { ...query("q", "Each of the first eight terms (runs of letters or digits) must appear somewhere in the label, dataset title or topic. Later terms are ignored. A single ASCII letter or digit must stand alone among ASCII letters and digits, so C does not match cases. Other terms match substrings. Only ASCII case matching is reliable. Blank or omitted q applies no text filter. Nonblank q without terms matches nothing. Check the label and ID."), example: "sleep" },
      query("topic", "Topic or topic group."), query("dataset_id", "Exact regional dataset ID."), query("geo_type", "Geography level, e.g. county."),
      query("size", "Positive page size. At most 200 measures per response.", { ...integer, minimum: 1, maximum: Number.MAX_SAFE_INTEGER, default: 50 }),
      query("from", "Zero-based offset. Advance by the number of measures returned until you reach total.", { ...integer, minimum: 0, maximum: Number.MAX_SAFE_INTEGER, default: 0 }),
    ],
    responses: {
      200: { description: "Use measures[].id as measure_id.", headers: corsHeader, content: json(ref("CommonsMeasures")) },
      400: failure("Invalid or repeated size or from parameter."),
      503: failure("The Data Commons is temporarily unavailable."),
    },
  } },
  "/api/data/v1/observations": {
    get: {
      operationId: "getCommonsObservations", summary: "Query regional values using one URL-encoded JSON filters parameter",
      parameters: [
        { name: "filters", in: "query", required: true, content: { "application/json": {
          schema: ref("ObservationFilter"), example: { op: "and", content: [
            condition("measure_id", "cdc-swc5-untb/sleep-ageadjprv"), condition("county", ["Bucks", "Camden"]),
          ] },
        } } },
        query("fields", "Comma-separated columns. dataset_id is always included in JSON."),
        query("sort", "Comma-separated field:asc or field:desc terms."), query("facets", "Comma-separated facet fields. " + facetNote),
        query("from", "Zero-based offset.", observationPage.from), query("size", "Page size, capped at 1000.", observationPage.size),
        query("format", "Response format.", { ...formats, default: "json" }),
      ],
      responses: observationResponses,
    },
    post: {
      operationId: "queryCommonsObservations", summary: "Run a read-only observations query with a JSON body",
      description: "The example compares CMS cost report rows by provider and fiscal period. For report 824835, other is 824835 in the 2024 file and report 824835 in history. Match both forms when searching by report number. Keep each row’s exact key for provenance.",
      parameters: [query("format", "Only URL option. Defaults to JSON when omitted from both URL and body. If supplied twice the values must agree.", formats)],
      requestBody: { required: true, content: { "application/json": {
        schema: ref("ObservationQuery"), example: { filters: { op: "and", content: [
          condition("dataset_id", ["regional:cms-hospital-cost-report-2024", "regional:cms-hospital-cost-report-history"]),
          condition("geo_id", "facility:390111"), condition("period", "2024-07-01/2025-06-30"),
        ] }, fields: ["measure_id", "other", "value"], sort: ["measure_id:asc"] },
      } } },
      responses: observationResponses,
    },
  },
};

function discovery(operationId: string, summary: string, schema: keyof typeof discoverySchemas, parameters: object[] = []) {
  return { get: { operationId, summary, parameters, responses: {
    200: { description: "Current Data Commons records.", headers: corsHeader, content: {
      ...json(ref(schema)), ...(schema === "CommonsSearch" && { "text/csv": { schema: textField } }),
    } },
    ...(parameters.length > 0 && {
      400: failure("Invalid or unsupported selection."),
      429: failure("Too many requests. Retry in one minute."),
    }),
    ...(schema === "CommonsResolution" && { 404: failure("No entity has this identifier.") }),
    503: failure("The Data Commons is temporarily unavailable."),
  } } };
}
const discoveryPaths = {
  "/api/data/v1/search": discovery("searchCommons", "Search regional names and public billing code titles. Use /api/data/v1/measures for measures.", "CommonsSearch", [
    { ...query("q", "Match all of the first eight word prefixes with at least two letters or a digit. Supply each parameter once.", { ...textField, maxLength: 200 }), required: true, example: "sleep" },
    query("kind", "Limit results to one kind.", { ...textField, enum: searchKinds }),
    query("county", "One regional county name or FIPS code. Omit for billing codes."),
    query("system", "Billing code system such as MS-DRG. Requires kind=code.", { ...textField, pattern: "^[A-Z0-9-]{2,16}$" }),
    query("size", "Maximum results. Narrow the search when more may match.", { type: "integer", minimum: 1, maximum: 50, default: 20 }),
    query("format", "CSV includes kind, id, name, county_fips, county and href. JSON also provides dataset provenance links.", { ...textField, enum: ["json", "csv"], default: "json" }),
  ]),
  "/api/data/v1/resolve": discovery("resolveCommons", "List all matches for one identifier", "CommonsResolution", [
    { ...query("id", "Supply only id, exactly once. Matching ignores case.", { ...textField, pattern: "^[A-Za-z0-9][A-Za-z0-9:._ -]{0,119}$" }), required: true, example: "390174" },
  ]),
  "/api/data/v1/datasets": discovery("listCommonsDatasets", "List regional datasets with source notices and provenance links", "CommonsDatasets"),
};
const graphicSlug = segment("slug", "emergency-visits", "Use id from graphics.");
const answerSlug = segment("slug", "overdoses", "Use id from questions.");
const editionParam = (example: string) => segment("edition", example, "Copy the exact edition string from the catalog.");
function comparison(operationId: string, summary: string, schema: keyof typeof comparisonSchemas, parameters: object[] = []) {
  const journal = schema === "JournalReport";
  const dynamic = journal || schema === "RecruitingStudies" || schema === "StudyCohorts";
  return { get: { operationId, summary, parameters, responses: {
    200: { description: dynamic ? "Current directory projection." : "Published evidence. May be cached for five minutes.",
      headers: corsHeader, content: { ...json(ref(schema)), ...(journal && { "text/csv": { schema: textField } }) } },
    ...(dynamic ? {
      404: failure("This directory collection is not published."),
      503: directoryUnavailable(journal ? "The journal index is unavailable or refreshing. Check the mode and retry later." : "The directory is unavailable."),
    } : {
      ...(schema === "GraphicCatalog" || schema === "AnswerCatalog" || schema === "AnswerEdition" ? { 400: failure("Invalid selection.") } : {}),
      ...(schema === "GraphicCatalog" || schema === "AnswerCatalog" ? {} : { 404: failure("No matching publication or edition.") }),
      ...(schema === "GraphicCatalog" || schema === "GraphicEdition" ? { 503: failure("Graphics are temporarily paused. Retry after ten minutes.") } : {}),
    }),
  } } };
}
const comparisonPaths = {
  "/api/data/v1/graphics": comparison("listGraphics", "Search all opening comparisons and their data manifests", "GraphicCatalog", [
    query("q", "All words must occur in the title, topic, answer, publisher, scope or ID. Supply once.", { ...textField, maxLength: 160 }),
  ]),
  "/api/data/v1/graphics/{slug}": comparison("getGraphic", "Read the current opening comparison, independent of interactive selections", "GraphicEdition", [graphicSlug]),
  "/api/data/v1/graphics/{slug}/{edition}": comparison("getGraphicEdition", "Read a dated opening comparison with source, scope and files", "GraphicEdition", [graphicSlug, editionParam("2026-12-24")]),
  "/api/data/v1/answers": comparison("listAnswers", "Search research questions and return every published edition of each match", "AnswerCatalog", [
    { ...query("q", "Match all terms within one edition, including subject keywords, places or source names. Omit for the full catalog.", { ...textField, minLength: 1, maxLength: 160 }), example: "uninsured poverty" },
  ]),
  "/api/data/v1/answers/{slug}": comparison("getAnswer", "Read the latest answer or select an overdose edition by date", "AnswerEdition", [
    answerSlug, { ...query("as_of", "Only for overdoses. Select the latest evidence available by this date.", { ...textField, format: "date" }), example: "2025-05-01" },
  ]),
  "/api/data/v1/answers/{slug}/{edition}": comparison("getAnswerEdition", "Read a specific answer and its evidence files", "AnswerEdition", [answerSlug, editionParam("2025-04-29")]),
  "/api/directory/drawings/studies": comparison("getRecruitingStudies", "Registry studies still marked RECRUITING at least five years after first posting as of each check. Verify local site status separately.", "RecruitingStudies"),
  "/api/directory/drawings/studies/cohorts": comparison("getStudyCohorts", "Read visible study dates and conditions with historical cohort status", "StudyCohorts"),
  "/api/directory/drawings/journals": comparison("getJournalReport", "Explore the current journal index when publications are visible. Check day, inputs and applied choices on each response.", "JournalReport", [
    query("mode", "Comparison to run.", { ...textField, enum: journalModes, default: "journals" }),
    ...["a", "b"].map(name => query(name, "Comparison subject for this mode. Use inputs for its label and allowed values.", { ...textField, maxLength: 256 })),
    query("pick", "Select a chart group using its key.", { ...textField, maxLength: 256 }),
    query("include", "Journal shelves ranking.", { ...textField, enum: ["health", "all"] }),
    query("topic", "Desk topic from inputs in topics mode or a second institution key in journals mode.", { ...textField, maxLength: 256 }),
    query("search", "Journal title search.", { ...textField, maxLength: 256 }),
    query("cut", "Minimum authors for bylines.", { ...textField, enum: ["2", "5", "10", "20", "30"] }),
    query("page", "Paper page, 20 per page.", { type: "integer", minimum: 1, maximum: 5000 }),
    query("format", "Omit for JSON. Download chart values or this page of paper records as CSV.", { ...textField, enum: ["records", "chart"] }),
  ]),
};

export function openApiDocument(origin: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: "The Valley Desk directory and Data Commons API",
      version: serverVersion,
      summary: "Read-only JSON for healthcare research and regional public data connected to the nine-county Delaware Valley.",
      description:
        `Read-only. Start at /api/data/v1 for the Data Commons index. Public JSON routes allow cross-origin reads without credentials. The optional filing index requires a same-origin browser request. Check the source license, citation and notice on each dataset before reuse. Directory listing routes return ${directoryPageSize} records a page; the page size is fixed. Directory listings are not cached, so a removal takes effect on the next request. Source dates (published, pushed, last_updated, released, publisher_updated, publisher_created) are the dates the work's own sources record; added is only the date a record was added to the directory. Use /api/data/v1/measures to find IDs for /api/data/v1/observations. Check /api/data/v1/answers separately for dated findings and evidence files, including ACS C27016 health insurance by poverty level (poverty-insurance/2020-2024, counties.csv) and Philadelphia city overdose counts (overdoses/2026-05-11, counts.csv). See /api/data/v1/graphics for comparisons. Follow each api link to cite an edition. Directory drawings depend on visible source collections. Agents can also use the MCP server at ${origin}/mcp. The values inside the regional datasets have their own query API at ${origin}/api/data/v1, described by ${origin}/api/data/v1/_mapping.`,
      license: { name: "MIT", identifier: "MIT" },
    },
    externalDocs: { description: "Setup for assistants and the REST API", url: origin + "/discover/connect#rest" },
    servers: [{ url: origin }],
    paths: { ...commonsPaths, ...discoveryPaths, ...observationPaths, ...comparisonPaths, ...Object.fromEntries(directoryApiRoutes.map((route) => [route.path, operation(route)])), "/api/data/v1/provenance": provenanceOperation },
    components: { schemas: { ...schemas, ...commonsSchemas, CommonsInterval: fields(uncertaintyFields), ...discoverySchemas, ...observationSchemas, ...comparisonSchemas } },
  };
}

export function serveOpenApi(request: Request, origin: string) {
  if (request.method === "OPTIONS") return directoryPreflight();
  const head = request.method === "HEAD";
  if (request.method !== "GET" && !head) {
    return new Response(null, { status: 405, headers: { ...directoryApiCors, allow: "GET, HEAD, OPTIONS", "cache-control": "no-store" } });
  }
  return new Response(head ? null : JSON.stringify(openApiDocument(origin)), {
    headers: {
      ...directoryApiCors,
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "x-robots-tag": "noindex",
    },
  });
}
