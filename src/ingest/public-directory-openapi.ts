// The public directory JSON API, described once. The OpenAPI document at /api/openapi.json and the
// REST section of /discover/connect are both built from these tables, and
// test/directory-openapi.test.ts fails when a route or query parameter the handler reads is missing.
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
  Error: record({ error: { type: "string", description: "A code such as directory_unavailable, publication_not_found or publication_removed." } }, ["error"]),
  Page: {
    type: "object",
    description: "Fields every list response carries beside its records.",
    properties: {
      page: { type: "integer" },
      page_size: { type: "integer", const: directoryPageSize },
      total: { type: "integer", description: "Matching works. Versions of one paper count once." },
      record_total: { type: "integer", description: "Matching records." },
      total_is_lower_bound: { type: "boolean", description: "Present and true when a text search stopped counting at 2,000." },
      total_pages: { type: "integer" },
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
      institution: { type: "string" },
      county: { type: "string" },
      ...evidence,
      pushed: { type: "string", description: "Source date: last code push." },
      created: { type: "string", description: "Source date: GitHub creation." },
      added,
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
      authors: { type: "array", items: { type: "object", properties: { name: { type: "string" },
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
      retracted: { type: "boolean" },
      added,
    },
    ["id", "title", "label"],
  ),
  ClinicalStudy: record(
    {
      id: { type: "string", description: "NCT number." },
      title: { type: "string" },
      type: { type: "string" },
      status: { type: "string", description: "Overall registry status for the study." },
      first_posted: sourceDate("first registry posting."),
      last_updated: sourceDate("latest registry update."),
      conditions: strings,
      sites: { type: "array", items: { type: "object", properties: {
        facility: { type: "string" }, city: { type: "string" }, state: { type: "string" },
        zip: { type: "string" }, county: { type: "string" }, status: nullable("string"),
        kind: { type: "string", enum: ["placeholder", "person", "office"], description: "Present only when the registry named a placeholder, a person or an office. Absent for a named site." },
        display_name: { type: "string", description: "Directory name for the site, when it differs from the registry text." },
      } } },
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
      papers: strings,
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
      ? { allOf: [ref("Page"), { type: "object", properties: { [route.key]: { type: "array", items: ref(route.schema) } }, required: [route.key] }] }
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
        503: failure("Removal records or the index could not be read, so no records are returned."),
      },
    },
  };
}

/** The Commons provenance route: where a value came from, how it was made and what it supports. */
const provenanceOperation = {
  get: {
    operationId: "dataProvenance",
    summary: "Trace a Data Commons value or measure: release, native source row, transformation, limits, earlier versions and valid comparisons",
    parameters: provenanceParameters.map(({ name, description, example }) => ({ name, in: "query", description, schema: { type: "string" }, ...(example ? { example } : {}) })),
    responses: {
      200: { description: "Provenance for the measure, value or dataset.", headers: corsHeader, content: json({ type: "object" }) },
      400: failure("A parameter is unknown or malformed."),
      404: failure("No measure or dataset with that ID."),
      503: failure("The data commons could not answer."),
    },
  },
};

export function openApiDocument(origin: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: "The Valley Desk directory API",
      version: serverVersion,
      summary: "Read-only JSON for healthcare research and regional public data connected to the nine-county Delaware Valley.",
      description:
        `Public, read-only and unauthenticated. Every response allows any origin (Access-Control-Allow-Origin: *), and OPTIONS answers CORS preflight. List routes return ${directoryPageSize} records a page; the page size is fixed. Responses are not cached, so a removal takes effect on the next request. Source dates (published, pushed, last_updated, released, publisher_updated, publisher_created) are the dates the work's own sources record; added is only the date a record was added to the directory. For agents, the same records are available from the MCP server at ${origin}/mcp. The values inside the regional datasets have their own query API at ${origin}/api/data/v1, described by ${origin}/api/data/v1/_mapping.`,
      license: { name: "MIT", identifier: "MIT" },
    },
    externalDocs: { description: "Setup for assistants and the REST API", url: origin + "/discover/connect#rest" },
    servers: [{ url: origin }],
    paths: { ...Object.fromEntries(directoryApiRoutes.map((route) => [route.path, operation(route)])), "/api/data/v1/provenance": provenanceOperation },
    components: { schemas },
  };
}

export function serveOpenApi(request: Request, origin: string) {
  if (request.method === "OPTIONS") return directoryPreflight();
  const head = request.method === "HEAD";
  if (request.method !== "GET" && !head) {
    return new Response(null, { status: 405, headers: { ...directoryApiCors, allow: "GET, HEAD, OPTIONS", "cache-control": "no-store" } });
  }
  return new Response(head ? null : JSON.stringify(openApiDocument(origin), null, 2), {
    headers: {
      ...directoryApiCors,
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "x-robots-tag": "noindex",
    },
  });
}
