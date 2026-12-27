import { schemas as priceSchemas } from "../ingest/commons-openapi/prices";
import { graphicCorrectionSchema } from "../data/graphic-correction";
import { findEditions } from "./editions";
import { commonsApi, commonsPath, findMeasures, query as commonsQuery, type CommonsDb } from "../data/commons";
import { reviewedRecords, reviewSources } from "../data/commons-records";
import { categoryLabels, historyEvent, historyEvents, historyFilters, serviceLabels, stageLabels } from "../data/commons-history";
import { provenance } from "../data/commons-provenance";
import { codeMeaningsData } from "../data/code-meanings";
import { unifiedData } from "../data/commons-unified";
import { hospitalPricesApi, priceDirectoryRevision } from "../data/commons-hospital-prices";
import { countyNames as commonsCounties, queryLinks, QueryError } from "../data/commons-query";
import { datasetUseGuidance, softwareUseGuidance } from "../ingest/directory-use-guidance";
import { regionalDataApi, regionalDataId, regionalDataPath } from "../ingest/regional-data-contract";
import { regionalDataEnabled, type PublicRegionalData } from "../ingest/regional-data-read";
// Read-only directory tools shared by the MCP server and, through it, the WebMCP page tools.
// Record reads go through servePublicDirectory, the handler behind the public JSON API, so
// removals, the fail-closed check and version filtering behave exactly as they do on the site.
import { counties, projectPath } from "../ingest/public-directory-data";
import { readProjectCatalog } from "../ingest/public-directory-store";
import { dataVersion } from "../ingest/public-directory-cache";
import { institutionRefs, removalIds, servePublicDirectory } from "../ingest/public-directory";
import {
  dateBound,
  facetSlug,
  optionsFor,
  pubPath,
  publicationTitle,
  studyPath,
  studiesApi,
  studyId,
  datasetPath,
  datasetsApi,
  datasetId,
  dataTypeLabel,
  accessLevels,
  registryLabel,
  siteName,
  rows,
  type Institution,
  type Publication,
  type ClinicalStudy,
  type Dataset,
  type ResearchDb,
} from "../ingest/public-directory-research";

export const limits = {
  pageSize: 24, // Fixed by the directory API. Every page holds at most this many records.
  maxPage: 1000,
  resultBytes: 60_000,
  queryLength: 200,
  filterLength: 180,
  bylineNames: 25,
  listEntries: 300,
  facetMemoMs: 300_000,
};

export type ToolContext = { db?: ResearchDb; dataDb?: CommonsDb; origin: string; publicationsEnabled: boolean; now?: Date };
type Args = Record<string, string | number | undefined>;
type Property = {
  type: "string" | "integer";
  description: string;
  enum?: readonly string[];
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
};
type InputSchema = {
  type: "object";
  properties: Record<string, Property>;
  required?: string[];
  additionalProperties: false;
};

class ToolError extends Error {}
class Unavailable extends Error {}

const sha256Pattern = "^[a-f0-9]{64}$";
const datePattern = "^\\d{4}(-\\d{2}(-\\d{2})?)?$";
const dayPattern = "^\\d{4}-\\d{2}-\\d{2}$";
const countyNames = counties.map((county) => county.name);
const text = (description: string, maxLength = limits.filterLength): Property => ({
  type: "string",
  description,
  maxLength,
});
const filters = {
  kind: { type: "string", description: "Limit to software projects, publications, clinical studies or research datasets.", enum: ["project", "publication", "study", "dataset"] },
  institution: text("Institution name or id, for example \"Drexel University\". list_institutions returns the names."),
  topic: text("Topic name, for example \"Medical imaging\". list_topics_and_counties returns the names."),
  county: { type: "string", description: "One of the nine Delaware Valley counties.", enum: countyNames },
  site: text("Study site name, city or ZIP. Requires kind=study. County and recruitment filters apply to the same site.", 120),
  local_recruiting: { type: "integer", minimum: 1, maximum: 1, description: "With kind=study, set to 1 to require a matching local site marked recruiting. Overall study status alone is insufficient." },
  page: { type: "integer", description: "Page number. Each page holds up to 24 records.", minimum: 1, maximum: limits.maxPage },
} satisfies Record<string, Property>;

// Source dates are the dates the work's own source records. The date added is the directory's own.
const sourceDates = (regional: boolean) =>
  "a paper's publication date, a project's last code push, a study's last registry update" +
  (regional ? ", a research dataset's release date or a regional data publisher's last update" : " or a research dataset's release date");
const dateRange = (regional: boolean) => ({
  date_from: { type: "string", description: `Earliest source date, inclusive: ${sourceDates(regional)}. Records without a source date are left out. YYYY, YYYY-MM or YYYY-MM-DD.`, pattern: datePattern },
  date_to: { type: "string", description: `Latest source date, inclusive: ${sourceDates(regional)}. Records without a source date are left out. YYYY, YYYY-MM or YYYY-MM-DD.`, pattern: datePattern },
}) satisfies Record<string, Property>;
const sortArgument = (regional: boolean): Property => ({
  type: "string",
  description: `date (recommended): newest source date first (${sourceDates(regional)}), the same dates date_from and date_to use. title: A to Z. added: newest additions to the directory first, by the date added to the directory rather than a source date; this is the order when sort is omitted and there is no query. A query without sort is ordered by relevance.`,
  enum: ["added", "date", "title"],
});
const addedNote = "This is the date the record was added to the directory, not a source date; prefer date_from or date_to with sort=date to find recent work.";

const listing = {
  type: "object",
  properties: {
    id: { type: "string", description: "Directory id. Pass it to fetch." },
    kind: { type: "string", enum: ["project", "publication", "study", "dataset"] },
    title: { type: "string" },
    url: { type: "string", description: "The Valley Desk page for this record. Cite this URL." },
    label: { type: "string", enum: ["Verified", "Listed"], description: "Strength of the regional evidence." },
    connection: { type: "string", description: "The observed regional connection, as recorded." },
    summary: { type: "string" },
    topic: { type: "string" },
    institutions: { type: "array", items: { type: "string" } },
    counties: { type: "array", items: { type: "string" } },
    dates: {
      type: "object",
      description: "Source dates: published (a paper appeared), pushed (project code last changed), last_updated (the registry last updated a study), released (a repository released a dataset). added: the date the record was added to the directory, not a source date.",
      properties: { published: { type: "string" }, pushed: { type: "string" }, last_updated: { type: "string" }, released: { type: "string" }, added: { type: "string" } },
    },
    type: { type: "string" },
    venue: { type: "string" },
    retracted: { type: "boolean" },
    status: { type: "string", description: "Overall study status only." },
    overall_status: { type: "string" },
    matching_sites: { type: "array", description: "Registry sites matching the location and recruitment filters. A null status means unknown. Registry update and source check dates apply to the study.", items: {
      type: "object", properties: { display_name: { type: "string" }, county: { type: "string" }, status: { type: ["string", "null"] } }, required: ["display_name", "county", "status"],
    } },
    source_checked: { type: "string" },
    repository: { type: "string", description: "For a dataset, the repository that holds it." },
    access: { type: "string", description: "For a dataset: Open, Registration or Controlled." },
    how_to_use: { type: "array", description: "Source-grounded use guidance for software or deposited datasets.", items: { type: "object" } },
  },
  required: ["id", "kind", "title", "url", "label", "dates"],
};
const pageSchema = {
  type: "object",
  properties: {
    results: { type: "array", items: listing },
    page: { type: "integer" },
    page_size: { type: "integer" },
    total_pages: { type: "integer" },
    total_records: { type: "integer" },
    total_is_lower_bound: { type: "boolean", description: "If true, total_records is a minimum and total_pages covers the searchable window only. Narrow filters for more." },
    total_works: { type: "integer", description: "Distinct works when counted exactly." },
    compact: { type: "boolean", description: "Optional details were omitted. Use fetch with each id." },
    browse_url: { type: "string", description: "The same search on the site." },
  },
  required: ["results", "page", "page_size", "total_pages", "total_records"],
};
const countSchema = (extra: Record<string, unknown>) => ({
  type: "array",
  items: {
    type: "object",
    properties: { name: { type: "string" }, url: { type: "string" }, listings: { type: "integer" }, ...extra },
    required: ["name", "url", "listings"],
  },
});

// Hints for hosts. The directory is a bounded catalog and every tool only reads it.
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const meta = (invoking: string, invoked: string) => ({
  securitySchemes: [{ type: "noauth" }],
  "openai/toolInvocation/invoking": invoking,
  "openai/toolInvocation/invoked": invoked,
});

type Tool = {
  name: string;
  title: string;
  description: string;
  inputSchema: InputSchema;
  outputSchema: Record<string, unknown>;
  run: (args: Args, context: ToolContext) => Promise<Record<string, unknown>>;
  invoking: string;
  invoked: string;
};

const researchMetadata = filters.kind.enum.map((kind) => ({
  type: "object",
  properties: {
    kind: { const: kind },
    label: listing.properties.label,
    dates: listing.properties.dates,
    ...(kind === "study" ? { overall_status: listing.properties.overall_status, matching_sites: listing.properties.matching_sites } : {}),
    ...(kind === "project" || kind === "dataset" ? { how_to_use: listing.properties.how_to_use } : {}),
    ...(kind === "publication" ? { publication_url: { type: "string" } } : {}),
    ...(kind === "dataset" ? { repository_url: { type: "string" } } : {}),
  },
  required: ["kind", "label", "dates"],
}));

const offsetArgument: Property = { type: "integer", description: "Resume at next_offset using the same filters.", minimum: 0, maximum: 1000000 };
const offsetFields = { offset: { type: "integer" }, next_offset: { type: ["integer", "null"] }, truncated: { type: "boolean" } };
const tools: Tool[] = [
  {
    name: "search",
    title: "Search the research directory",
    description:
      "Search The Valley Desk directory of healthcare research software, publications, clinical studies and research datasets connected to the nine-county Delaware Valley (Philadelphia region). Matches titles, topics, institutions and keywords. Every filter is optional. Returns up to 24 records per page with the site URL, the Verified or Listed evidence label and labelled source dates. For recent work, filter with date_from or date_to and use sort=date.",
    inputSchema: {
      type: "object",
      properties: {
        query: text("Words to match, for example \"sepsis prediction\".", limits.queryLength),
        ...filters,
        label: { type: "string", description: "Limit to one regional evidence label.", enum: ["Verified", "Listed"] },
        ...dateRange(false),
        added_from: { type: "string", description: "Earliest date added to the directory, inclusive. " + addedNote + " YYYY, YYYY-MM or YYYY-MM-DD.", pattern: datePattern },
        added_to: { type: "string", description: "Latest date added to the directory, inclusive. " + addedNote + " YYYY, YYYY-MM or YYYY-MM-DD.", pattern: datePattern },
        sort: sortArgument(false),
      },
      additionalProperties: false,
    },
    outputSchema: pageSchema,
    run: (args, context) => search(args, context),
    invoking: "Searching The Valley Desk",
    invoked: "Searched The Valley Desk",
  },
  {
    name: "fetch",
    title: "Get one directory record",
    description:
      "Get one publication, software project, clinical study or research dataset by its directory id (from search or whats_new) or its thevalleydesk.org URL. Returns the regional connection and its source alongside kind-specific details.",
    inputSchema: {
      type: "object",
      properties: { id: text("Directory id such as \"doi:10.1000/example\" or \"474026\", or the record's thevalleydesk.org URL.", 600) },
      required: ["id"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        text: { type: "string", description: "The record as plain text." },
        url: { type: "string", description: "The Valley Desk page for this record. Cite this URL." },
        metadata: { type: "object", oneOf: researchMetadata },
      },
      required: ["id", "title", "text", "url", "metadata"],
    },
    run: (args, context) => fetchRecord(String(args.id), context),
    invoking: "Reading the directory record",
    invoked: "Read the directory record",
  },
  {
    name: "whats_new",
    title: "New listings since a date",
    description:
      "List records added to The Valley Desk directory on or after a date, newest additions first. since is the date added to the directory, not a publication, release or update date. To find recently published or updated work, use search with date_from and sort=date instead.",
    inputSchema: {
      type: "object",
      properties: {
        since: { type: "string", description: "Earliest date added to the directory, inclusive, as YYYY-MM-DD. This is not a source date such as a publication or release date.", pattern: dayPattern },
        ...filters,
      },
      required: ["since"],
      additionalProperties: false,
    },
    outputSchema: pageSchema,
    run: ({ since, ...rest }, context) => search({ ...rest, added_from: since, sort: "added" }, context, "/discover/new"),
    invoking: "Checking new listings",
    invoked: "Checked new listings",
  },
  {
    name: "list_institutions",
    title: "List institutions",
    description:
      "List the regional institutions in The Valley Desk directory with the number of listings recorded for each. Use a returned name as the institution filter in search.",
    inputSchema: { type: "object", properties: { offset: offsetArgument }, additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: {
        institutions: countSchema({
          id: { type: "string" },
          also_known_as: { type: "array", items: { type: "string" } },
          counties: { type: "array", items: { type: "string" } },
        }),
        ...offsetFields,
      },
      required: ["institutions"],
    },
    run: async (args, context) => {
      const { institutions } = await facets(context);
      return arrayPage({ institutions }, "institutions", Number(args.offset ?? 0), context.origin + "/discover/works", limits.listEntries);
    },
    invoking: "Listing institutions",
    invoked: "Listed institutions",
  },
  {
    name: "list_topics_and_counties",
    title: "List topics and counties",
    description:
      "List the topics and the nine Delaware Valley counties in The Valley Desk directory with the number of listings recorded for each. Use a returned name as the topic or county filter in search.",
    inputSchema: { type: "object", properties: { offset: offsetArgument }, additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: { ...offsetFields, topics: countSchema({}), counties: countSchema({ state: { type: "string" } }) },
      required: ["topics", "counties"],
    },
    run: async (args, context) => {
      const { topics, counties: places } = await facets(context);
      return arrayPage({ topics, counties: places }, "topics", Number(args.offset ?? 0), context.origin + "/discover/works", limits.listEntries);
    },
    invoking: "Listing topics and counties",
    invoked: "Listed topics and counties",
  },
  {
    name: "find_editions",
    title: "Find dated answers and interactive graphics",
    description: "Search The Valley Desk’s published answers and graphics about regional data by keyword or exact ID. Returns up to 10 editions per page. Cite url, edition and source together with scope. Graphic answers describe the opening selection only. Edition labels can differ from observation periods. Follow api for dated metadata and files for downloads.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        q: text("Match all words in titles, IDs, topics, findings, scope or publisher names. Answers also match subject keywords such as uninsured poverty.", 160),
        kind: { type: "string", enum: ["answer", "graphic"], description: "Choose research answers or graphics. Omit to search both." },
        id: text("Exact identifier, such as overdoses or emergency-visits.", 120),
        edition: text("Exact edition label from a result, such as 2025 or 2026-12-24.", 32),
        offset: offsetArgument,
      },
    },
    outputSchema: {
      type: "object", required: ["total", "results", "offset", "next_offset", "truncated"],
      properties: {
        ...offsetFields, total: { type: "integer", description: "Number of matching editions across all pages." },
        results: { type: "array", items: {
          type: "object", required: ["id", "edition", "kind", "title", "answer", "scope", "source", "url", "api", "files"],
          properties: {
            id: { type: "string" }, edition: { type: "string" }, kind: { type: "string", enum: ["answer", "graphic"] },
            title: { type: "string" }, topic: { type: "string" }, citation: { type: "string" }, answer: { type: "string" }, scope: { type: "string" },
            correction: graphicCorrectionSchema,
            latest: { type: "boolean", description: "Whether this is the latest edition of a research answer." },
            url: { type: "string", description: "Reader page." }, api: { type: "string", description: "Dated citation and evidence." },
            source: { type: "object", required: ["name", "url"], properties: { name: { type: "string" }, url: { type: "string" } } },
            files: { type: "array", description: "Evidence downloads. For graphics the manifest lists additional files and checksums.",
              items: { type: "object", required: ["name", "url"], properties: { name: { type: "string" }, url: { type: "string" } } } },
          },
        } },
      },
    },
    run: async (args, { origin }) => {
      const results = findEditions(origin, args);
      return arrayPage({ total: results.length, results, offset: 0, next_offset: null, truncated: false },
        "results", Number(args.offset ?? 0), origin + commonsApi + (args.kind === "graphic" ? "/graphics" : "/answers"), 10);
    },
    invoking: "Finding published editions",
    invoked: "Found published editions",
  },
];

const definitions = (source: Tool[]) => source.map(({ name, title, description, inputSchema, outputSchema, invoking, invoked }) => ({
  name,
  title,
  description,
  inputSchema,
  outputSchema,
  annotations: { title, ...annotations },
  _meta: meta(invoking, invoked),
}));
export const toolDefinitions = definitions(tools);
const regionalKind: Property = {
  ...filters.kind,
  description: "Limit to a listing kind, including regional public data resources.",
  enum: [...filters.kind.enum, "regional-data"],
};
const regionalListing = {
  type: "object",
  properties: {
    id: { type: "string" }, kind: { const: "regional-data" }, title: { type: "string" },
    url: { type: "string", description: "The Valley Desk resource page." },
    resource_url: { type: "string", description: "The publisher's resource URL." },
    summary: { type: "string" }, publisher: { type: "string" }, portal: { type: "string" },
    topic: { type: "string" }, counties: { type: "array", items: { type: "string" } },
    granularity: { type: ["string", "null"] }, time_span: { type: ["string", "null"] },
    update_cadence: { type: ["string", "null"] }, access: { enum: ["open", "registration", "controlled"] },
    license: { type: ["string", "null"] }, formats: { anyOf: [{ type: "array", items: { type: "string" } }, { type: "null" }] },
    api: { anyOf: [{ type: "object", properties: { url: { type: "string" }, type: { type: "string" } }, required: ["url", "type"] }, { type: "null" }] },
    how_to_use: { type: "object", properties: { step: { type: "string" }, url: { type: "string" }, caveats: { type: "array", items: { type: "string" } }, citation: { type: "string" } }, required: ["step", "url", "caveats", "citation"] },
    added: { type: "string", description: "Date the resource was added to the directory, not a source date." },
    checked: { type: "string", description: "Most recent successful source availability check." },
    publisher_updated: { type: ["string", "null"], description: "The publisher's own last update date, from its metadata. The source date that date_from, date_to and sort=date use." },
    metadata_reviewed: { type: "string", description: "Date the reviewed catalog metadata was verified." },
    dates: {
      type: "object",
      description: "publisher_updated: the publisher's last update, the source date. added: the date added to the directory, not a source date. checked: the latest successful availability check.",
      properties: { publisher_updated: { type: "string" }, added: { type: "string" }, checked: { type: "string" } },
    },
    papers: { type: "array", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" } }, required: ["id", "title"] } },
  },
  // Search results omit empty fields, as they do for the other kinds; fetch returns the full record.
  required: ["id", "kind", "title", "url", "resource_url", "summary", "publisher", "portal", "topic", "counties", "access", "how_to_use", "added", "checked", "dates"],
};
const enabledPageSchema = {
  ...pageSchema,
  properties: { ...pageSchema.properties, results: { type: "array", items: { oneOf: [listing, regionalListing] } } },
};
const enabledFetchSchema = {
  ...tools[1].outputSchema,
  properties: { ...(tools[1].outputSchema.properties as Record<string, unknown>), metadata: {
    type: "object",
    oneOf: [...researchMetadata, {
      type: "object", properties: { ...regionalListing.properties, url: { type: "string", description: "Publisher resource URL." } },
      required: ["kind", "url", "publisher", "how_to_use"],
    }],
  } },
};
const enabledDescriptions: Record<string, string> = {
  search: "Search The Valley Desk directory of healthcare research (software, publications, clinical studies and research datasets) and regional public data resources for the nine-county Delaware Valley (Philadelphia region). Matches titles, topics, institutions and keywords. Every filter is optional. Returns up to 24 records per page with the site URL and labelled source dates. Research listings carry Verified or Listed evidence labels; regional data resources describe their publisher, geographic coverage and access. For recent work, filter with date_from or date_to and use sort=date.",
  fetch: "Get one directory record by its id (from search or whats_new) or its thevalleydesk.org URL. A research listing returns its regional connection and source with kind-specific details; a regional data resource returns its publisher, geographic coverage, access, formats and how-to-use guidance.",
  whats_new: "List research listings and regional data resources added to The Valley Desk directory on or after a date, newest additions first. since is the date added to the directory, not a publication, release or publisher update date. To find recently published or updated work, use search with date_from and sort=date instead.",
  list_institutions: "List the regional institutions in The Valley Desk directory with the number of research listings and regional data resources recorded for each. Use a returned name as the institution filter in search.",
  list_topics_and_counties: "List the topics and the nine Delaware Valley counties in The Valley Desk directory with the number of research listings and regional data resources recorded for each. Use a returned name as the topic or county filter in search.",
};
// Argument text that names regional data, used only while it is visible.
const enabledProperties: Record<string, Property> = { kind: regionalKind, ...dateRange(true), sort: sortArgument(true) };
const enabledTools = tools.map((tool): Tool => ({
  ...tool,
  description: enabledDescriptions[tool.name] ?? tool.description,
  inputSchema: tool.inputSchema.properties.kind === filters.kind
    ? {
        ...tool.inputSchema,
        properties: Object.fromEntries(Object.entries(tool.inputSchema.properties).map(([key, value]) => [key, enabledProperties[key] ?? value])),
      }
    : tool.inputSchema,
  outputSchema: tool.name === "search" || tool.name === "whats_new" ? enabledPageSchema : tool.name === "fetch" ? enabledFetchSchema : tool.outputSchema,
}));
const enabledDefinitions = definitions(enabledTools);
const enabledSchemas = new Map(enabledTools.map((tool) => [tool.name, tool.inputSchema]));
export async function definitionsFor(context: ToolContext) {
  const base = await regionalDataEnabled(context.db) ? enabledDefinitions : toolDefinitions;
  return context.dataDb ? [...base, ...dataDefinitions] : base;
}
export const hasTool = (name: unknown) => tools.some((tool) => tool.name === name) || dataTools.some((tool) => tool.name === name);

// The Valley Data Commons: values inside the regional datasets, through the same query layer as
// /api/data/v1. Listed only where the data database is bound.
const geoTypes = ["county", "tract", "tract-2010", "tract-group", "block-group", "block-group-2010", "zcta", "place", "planning-district", "city", "municipality", "state", "nation", "facility", "filing-organization"] as const;
function countyList(value: unknown) {
  if (value === undefined) return undefined;
  const names = String(value).split(",").map((c) => c.trim().replace(/ county$/i, ""));
  const known = Object.values(commonsCounties);
  const found = names.map((n) => known.find((k) => k.toLowerCase() === n.toLowerCase()));
  if (found.some((n) => !n)) throw new ToolError(`counties must be names from: ${known.join(", ")}.`);
  return found as string[];
}
function data(context: ToolContext) {
  if (!context.dataDb) throw new ToolError("The regional data commons is not available on this server.");
  return context.dataDb;
}
async function guarded<T>(work: () => Promise<T>) {
  try { return await work(); } catch (error) {
    if (error instanceof QueryError) throw new ToolError(error.message);
    throw error;
  }
}
const sourceSchema = { type: "array", description: "Each dataset the values come from, with its citation and the publisher's required notice. Show the notice with the values.", items: { type: "object" } };
// Keep the shared envelope explicit. Publishers can add fields to the records inside it.
const stringField = { type: "string" };
const nullableString = { type: ["string", "null"] };
const countField = { type: "integer", minimum: 0 };
const objectField = { type: "object" };
const arrayOf = (items: object) => ({ type: "array", items });
const objectOf = (properties: Record<string, unknown>, ...required: string[]) => ({ type: "object", properties, required });
const cursorFields = {
  next_after: { ...nullableString, description: "Pass this as after with the same filters. Null ends the list." },
  next: { ...nullableString, description: "REST URL for the next page, or null." },
};
const ambiguous = objectOf({
  error: { const: "ambiguous" }, message: stringField,
  choices: arrayOf(objectOf({ kind: stringField, id: stringField, href: stringField }, "kind", "id", "href")),
}, "error", "message", "choices");
const collections = { type: "object", additionalProperties: countField };
const contextItem = { description: "Section-specific JSON value. A split_into pointer names a child collection." };
const codeContextSchema = {
  type: "object", oneOf: [
    objectOf({ sections: { type: "object", additionalProperties: objectOf({ collections }, "collections") } }, "sections"),
    objectOf({ section: stringField, collection: false, collections, source_path: stringField }, "section"),
    objectOf({ section: stringField, collection: stringField, key: stringField, item: contextItem }, "section", "collection", "key", "item"),
    objectOf({ section: stringField, collection: stringField, ...cursorFields,
      items: arrayOf(objectOf({ key: stringField, item: contextItem }, "key", "item")),
    }, "section", "collection", "items", "next_after", "next"),
  ],
};
const hospitalSchema = {
  type: "object", oneOf: [
    objectOf({
      id: stringField, name: stringField, ccn: nullableString, county_fips: nullableString, counties: arrayOf(stringField),
      status: stringField, sites: arrayOf(objectField), covers: { type: ["object", "null"] },
      price_files: arrayOf(objectOf({ id: stringField, name: stringField, updated: nullableString }, "id")),
      program_340b: { type: ["object", "null"] }, records: objectField, links: objectField,
    }, "id", "name"),
    objectOf({ id: stringField, ...cursorFields, contract_pharmacies: arrayOf(objectOf({
      pharmacy: stringField, status: stringField, record_id: stringField, county_fips: nullableString,
      begin: nullableString, end: nullableString,
    }, "pharmacy", "status")) }, "id", "contract_pharmacies", "next_after", "next"),
    ambiguous,
  ],
};
const contractCounts = objectOf({
  active: countField, ended: countField, future: countField, total: countField, dates_out_of_order: countField,
}, "active", "ended", "future", "total", "dates_out_of_order");
const programSchema = {
  type: "object", oneOf: [
    objectOf({ id: false, as_of: stringField, audits: objectField,
      region: objectOf({ contract_network: contractCounts, outside_contract_network: contractCounts }),
      band: objectOf({ contract_network: contractCounts }),
      counties: arrayOf(objectOf({ county_fips: stringField, contract_network: contractCounts }, "county_fips")),
      by_year: objectOf({ first_contract_end: nullableString }),
      manufacturer_notices: arrayOf(objectOf({ text_read: { type: "boolean" }, dates_stated: arrayOf(stringField) })),
    }, "counties"),
    objectOf({ as_of: stringField, lanes: objectField, lane_counts: { type: "object", additionalProperties: countField },
      near_threshold: arrayOf(objectField), basis: stringField, caution: arrayOf(stringField),
    }, "lanes"),
    objectOf({ ...cursorFields, events: arrayOf(objectOf({
      kind: { enum: ["audit", "disclosure", "remedy", "policy"] },
      date: { ...nullableString, description: "Source year or day at its published precision." },
      date_precision: { enum: ["day", "year", "fiscal_year", "unknown"] }, date_basis: nullableString,
      record_id: stringField, title: stringField, subject_id: nullableString, entity_ids: arrayOf(stringField),
      county_fips: nullableString, counties: arrayOf(stringField), source_url: nullableString,
      period_start: nullableString, period_end: nullableString, scope: nullableString, amount_kind: nullableString,
      amount_usd: { type: ["number", "null"], description: "Amount for the reported scope. Null means no stated amount. A published zero is retained." },
    }, "kind", "record_id", "date_precision")) }, "events", "next_after", "next"),
    objectOf({ id: stringField, ccn: nullableString, name: stringField, status: stringField,
      id_340b: arrayOf(stringField), registrations: arrayOf(objectField), contract_pharmacies: objectField,
    }, "id"),
    ambiguous,
  ],
};
// Both interfaces serialize the same file, including campus and citation details.
const priceFileSchema = priceSchemas.PriceFile;
const pair = (second: object) => ({ type: "array", minItems: 2, maxItems: 2, prefixItems: [stringField, second] });
const priceMode = (mode: string, ...fields: string[]) => objectOf({
  mode: { const: mode }, ...Object.fromEntries(fields.map(key => [key, {}])),
}, "mode", ...fields);
const priceSchema = {
  ...objectOf({
    mode: { enum: ["files", "file", "codes", "rows"] }, files: arrayOf(priceFileSchema), file: priceFileSchema,
    total: countField, ...offsetFields, directory_sha256: { ...stringField, pattern: sha256Pattern },
    next: { ...nullableString, description: "REST path for the next codes or rows page, or null. For files use next_offset instead." },
    message: stringField, summary: priceSchemas.PriceSummary, metadata: { description: "Publisher file metadata." },
    codes: { ...arrayOf(pair(countField)), description: "Each pair contains the billing code and matching row count." },
    matches: countField, columns: { type: ["array", "null"], items: stringField }, shard: countField,
    rows: arrayOf(objectOf({
      n: { ...countField, description: "Source row number." }, shard: countField,
      c: { ...arrayOf(pair(nullableString)), description: "Code and code type pairs." },
      v: { type: ["array", "string"], items: nullableString, description: "Ordered source cells or a serialized source value. Use columns and summary.layout." },
    }, "n", "c", "v")),
  }, "mode", "next"),
  oneOf: [
    priceMode("files", "files", "total", "offset", "next_offset", "truncated", "directory_sha256"), priceMode("file", "file", "summary"), priceMode("file", "file", "message"),
    priceMode("codes", "file", "summary", "codes"), priceMode("rows", "file", "summary", "matches", "rows"),
  ],
};

const measuresPerPage = 50;
const dataTools: Tool[] = [
  {
    name: "find_record_sources",
    title: "Find publishers and hospital reporting in the Data Commons",
    description: "Find source IDs for query_records. Search by publisher, track or title, including hospital quality, finances, staffing, prices, facilities, safety and community needs.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        query: text("Words in the track, source ID, publisher or title.", limits.queryLength),
        page: { type: "integer", description: "Page number, 20 sources per page.", minimum: 1, maximum: limits.maxPage },
      },
    },
    outputSchema: { type: "object", properties: { total: { type: "integer" }, sources: sourceSchema }, required: ["total", "sources"] },
    run: async (args, context) => {
      const words = String(args.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const { sources } = await reviewSources(data(context));
      const found = sources.filter((s) => {
        const terms = [s.track, s.source_id, s.title, s.publisher].join(" ").toLowerCase();
        return words.every((word) => terms.includes(word));
      });
      const offset = (Number(args.page ?? 1) - 1) * 20;
      return { total: found.length, sources: found.slice(offset, offset + 20) };
    },
    invoking: "Finding reporting sources",
    invoked: "Found reporting sources",
  },
  {
    name: "query_records",
    title: "Read source records from the Data Commons",
    description: "Read a publisher's reviewed records, fields, reporting periods, source URLs and locators. Give source_id (from find_record_sources) for one publisher, or subject_id alone (such as facility:390174 from get_hospital) for one hospital across every source. Preserve the reporting unit, status and attribution. Continue with next_after using the same filters.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        source_id: text("Exact source ID from find_record_sources. Optional when subject_id or id is given."),
        id: text("Exact record ID.", 300),
        subject_id: text("Exact reporting entity ID.", 300),
        measure_id: text("Exact publisher measure ID within this source.", 300),
        county_fips: { type: "string", enum: Object.keys(commonsCounties), description: "Limit to one regional county FIPS code." },
        hospital_links: { type: "string", enum: ["1"], description: "Include 340B disclosures linked to the selected county_fips and facility subject_id. Both filters, when supplied, apply to the same linked site." },
        after: text("Cursor from the previous page.", 300),
        size: { type: "integer", description: "Maximum records per page, 1 to 20.", minimum: 1, maximum: 20 },
      },
    },
    outputSchema: { type: "object", properties: { records: { type: "array", items: { type: "object" } }, sources: sourceSchema, next_after: { type: ["string", "null"] } }, required: ["records", "sources", "next_after"] },
    run: (args, context) => guarded(async () => {
      const params = new URLSearchParams({ size: "10" });
      for (const [key, value] of Object.entries(args)) params.set(key, String(value));
      const result = await reviewedRecords(data(context), params);
      return cursorPage(result, "records", "id", context.origin + commonsApi + "/records?" + params);
    }),
    invoking: "Reading source records",
    invoked: "Read source records",
  },
  {
    name: "find_measures",
    title: "Find measures in the regional data commons",
    description:
      "Find measures inside The Valley Desk's regional public datasets for the nine-county Delaware Valley: CDC PLACES health estimates for counties, tracts and towns, American Community Survey tables, overdose deaths, influenza and RSV cases, COVID-19 deaths, DVRPC forecasts and health indicators, and site lists such as hospitals and pharmacies. Returns measure ids to pass to query_data, with each measure's dataset, unit, geography levels and period. Site datasets are queried with query_places.",
    inputSchema: {
      type: "object",
      properties: {
        query: text("All of the first eight terms must match the measure label, dataset title or topic. A single ASCII letter or digit must stand alone among ASCII letters and digits, as in hepatitis C or type 2. Other terms match substrings.", limits.queryLength),
        topic: text("Exact topic name, from a previous result."),
        geo_type: { type: "string", description: "Only measures available at this geography level.", enum: geoTypes },
        dataset_id: text("Only measures from this regional dataset id, such as regional:cdc-swc5-untb."),
        page: {
          type: "integer", description: `Result page, ${measuresPerPage} measures per page. Follow next_page until it is null.`,
          minimum: 1, maximum: Math.floor(Number.MAX_SAFE_INTEGER / measuresPerPage),
        },
      },
      additionalProperties: false,
    },
    outputSchema: objectOf({
      total: countField, measures: arrayOf(objectField), page: { type: "integer", minimum: 1 },
      next_page: { type: ["integer", "null"], description: "Use this page with the same filters. Null ends the list." },
      datasets_url: stringField,
    }, "total", "measures", "page", "next_page", "datasets_url"),
    run: (args, context) => guarded(async () => {
      const page = Number(args.page ?? 1);
      const found = await findMeasures(data(context), { q: args.query as string | undefined, topic: args.topic as string | undefined, geo_type: args.geo_type as string | undefined, dataset_id: args.dataset_id as string | undefined, size: measuresPerPage, from: (page - 1) * measuresPerPage });
      return {
        total: found.total, page, next_page: page * measuresPerPage < found.total ? page + 1 : null,
        measures: found.measures.map((m) => ({ id: m.id, label: m.label, dataset_id: m.dataset_id, dataset: m.dataset_title, unit: m.unit, topic: m.topic, geo_types: m.geo_types, period_start: m.period_start, period_end: m.period_end, source_field: m.source_field, ...(m.uncertainty && { uncertainty: m.uncertainty }), values: m.n, url: context.origin + commonsPath + "?measure=" + encodeURIComponent(m.id) })),
        datasets_url: context.origin + commonsApi + "/datasets",
      };
    }),
    invoking: "Finding measures",
    invoked: "Found measures",
  },
  {
    name: "query_data",
    title: "Query values from the regional data commons",
    description:
      "Return values for one measure from The Valley Desk's regional data commons, filtered by county, geography ID, geography level, period and strata (sex, race or ethnicity, age, other). Get measure_id from find_measures. Each value has its geography, county, period, confidence limits or range where published, and a suppression flag. Check marks even for reported values. Never add a replaced return to its replacement. For respiratory surveillance, use marks to count one modeled category per health service area, measure and week. Never sum shared water systems across counties or infer unique residents or current household safety. Use page_api for this page and detail_api for all columns. Legacy api carries filters only, with default paging and order. The explorer url is omitted for exact empty filters. Cite the returned sources and show their notices.",
    inputSchema: {
      type: "object",
      properties: {
        measure_id: text("Measure id from find_measures, such as cdc-swc5-untb/sleep-ageadjprv."),
        counties: text("Comma-separated county names, for example \"Bucks, Camden\". Omit for all available geographies. Filing organizations use mailing county."),
        geo_id: text("Exact geography ID, for example filing-organization:231352166 for CHOP."),
        geo_type: { type: "string", description: "Only this geography level.", enum: geoTypes },
        period: text("Exact period, such as 2023 or 2020-2024."),
        blank_policy: { type: "string", enum: ["exact"], description: "Match explicitly empty period, sex, race, age and other strings exactly. Without this option empty strings are ignored. Omitted fields are unrestricted." },
        fiscal_end_year: text("Fiscal year-end year, such as 2024, for exact start/end date periods."),
        sex: text("Exact sex stratum."), race: text("Exact race or ethnicity stratum."), age: text("Exact age stratum."), other: text("Exact other stratum. For CMS report 824835 use 824835 in the 2024 file and report 824835 in history."),
        sort: { type: "string", description: "place (default) or value, highest first.", enum: ["place", "value"] },
        size: { type: "integer", description: "Values per page, 1 to 200. Default 100.", minimum: 1, maximum: 200 },
        page: { type: "integer", description: "Result page.", minimum: 1, maximum: 250 },
      },
      required: ["measure_id"],
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { total: { type: "integer" }, observations: { type: "array", items: { type: "object" } }, sources: sourceSchema, url: { type: "string", description: "Explorer selection when representable." }, api: { type: "string", description: "Legacy filters only. Use page_api to reproduce this page." }, page_api: { type: "string" }, detail_api: { type: "string" }, selection: { type: "object" } }, required: ["total", "observations", "sources", "page_api", "detail_api", "selection"] },
    run: (args, context) => guarded(async () => {
      const content: unknown[] = [{ op: "=", content: { field: "measure_id", value: args.measure_id } }];
      const counties = countyList(args.counties);
      if (counties?.length) content.push({ op: "in", content: { field: "county", value: counties } });
      const exactFields = ["geo_id", "geo_type", "period", "fiscal_end_year", "sex", "race", "age", "other"];
      for (const field of exactFields) if (args[field] !== undefined) content.push({ op: "=", content: { field, value: args[field] } });
      const size = Number(args.size ?? 100);
      const filters = { op: "and", content };
      const request = { filters, size, from: (Number(args.page ?? 1) - 1) * size, sort: args.sort === "value" ? ["value:desc"] : ["geo_name:asc"], fields: ["measure", "unit", "geo_id", "geo_type", "geo_name", "county", "period", "sex", "race", "age", "other", "value", "low", "high", "suppressed", "measure_id", "marks", "value_status"] };
      const result = await commonsQuery(data(context), "observations", request);
      const params = new URLSearchParams({ measure: String(args.measure_id) });
      for (const c of counties ?? []) params.append("county", c);
      for (const field of exactFields) if (args[field] !== undefined) params.set(field, String(args[field]));
      // The explorer treats empty strata as unrestricted. Only link to a
      // selection it can represent, including for full-selection downloads.
      const exactBlank = exactFields.some(field => args[field] === "");
      return {
        ...result, ...queryLinks(context.origin, "observations", request),
        ...(!exactBlank && { url: context.origin + commonsPath + "?" + params }),
        api: context.origin + commonsApi + "/observations?filters=" + encodeURIComponent(JSON.stringify(filters)),
      };
    }),
    invoking: "Querying regional data",
    invoked: "Queried regional data",
  },
  {
    name: "trace_value",
    title: "Trace a value in the regional data commons",
    description:
      "Trace one regional data commons value, or a whole measure: the release it came from, the publisher's native row (with a query URL where the publisher's platform allows one), how the loader read and transformed it, its limits, earlier published versions, and which calculations it supports (difference, ratio, sum, per-capita, rank, trend), with the reason when one is not valid. Use measure_id, geo_id, period and strata exactly as query_data returns them. For a whole measure, omit geo_id, period and strata. An explicit release overrides as_of. Do not compute a comparison this tool marks invalid.",
    inputSchema: {
      type: "object",
      properties: {
        measure_id: text("Measure id from find_measures or query_data."),
        geo_id: text("Exact geography ID of one value, such as county:42101. Required with a period or strata."),
        period: text("Exact period of the value. Leave it out for a value published without a period, as query_data then returns none."),
        sex: text("Exact sex stratum, if any."), race: text("Exact race or ethnicity stratum, if any."), age: text("Exact age stratum, if any."), other: text("Exact other stratum, if any."),
        as_of: text("Use YYYY-MM-DD for the release in force at the end of the day. An explicit release overrides this date. same_day_releases lists releases loaded that day.", 10),
        release: text("Release ID from releases[].id. Overrides as_of. Use it to read an earlier release loaded the same day."),
      },
      required: ["measure_id"],
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { release: { type: ["object", "null"] }, releases: { type: "array", items: { type: "object" } }, comparability: { type: "object" }, value: { type: "object" } }, required: ["release", "releases", "comparability"] },
    run: (args, context) => guarded(async () => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(args)) params.set(key, String(value));
      // Empty arguments are dropped, so a value published without a period arrives with none, like its empty strata.
      if (params.has("geo_id") && !params.has("period")) params.set("period", "");
      const traced = await provenance(data(context), params, context.origin);
      if (!traced) throw new ToolError("No measure with that ID. Find one with find_measures.");
      return traced;
    }),
    invoking: "Tracing a value",
    invoked: "Traced a value",
  },
  {
    name: "query_places",
    title: "List sites from the regional data commons",
    description:
      "List sites from a regional site dataset in The Valley Desk's data commons, such as Pennsylvania hospitals, New Jersey licensed health care facilities or New Jersey pharmacies offering free naloxone. Filter by county and category. Each site has its name, category, address, county, coordinates when available and public attributes. Find dataset ids with find_measures or the datasets list. For water systems count each PWSID once using distinct_water_systems. Never sum shared systems across counties or infer unique residents or current household safety. Cite the returned sources and show their notices.",
    inputSchema: {
      type: "object",
      properties: {
        dataset_id: text("Regional dataset id, such as regional:pa-hospitals-2025."),
        counties: text("Comma-separated county names. Default: all nine."),
        category: text("Exact category."),
        size: { type: "integer", description: "Sites per page, 1 to 200. Default 100.", minimum: 1, maximum: 200 },
        page: { type: "integer", description: "Result page.", minimum: 1, maximum: 250 },
      },
      required: ["dataset_id"],
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { total: { type: "integer" }, places: { type: "array", items: { type: "object" } }, distinct_water_systems: { type: "integer" }, sources: sourceSchema, selection: { type: "object" }, page_api: { type: "string" }, detail_api: { type: "string" } }, required: ["total", "places", "sources"] },
    run: (args, context) => guarded(async () => {
      const content: unknown[] = [{ op: "=", content: { field: "dataset_id", value: args.dataset_id } }];
      const counties = countyList(args.counties);
      if (counties?.length) content.push({ op: "in", content: { field: "county", value: counties } });
      if (args.category !== undefined) content.push({ op: "=", content: { field: "category", value: args.category } });
      const size = Number(args.size ?? 100);
      const request = { filters: { op: "and", content }, size, from: (Number(args.page ?? 1) - 1) * size, sort: ["name:asc"] };
      return { ...await commonsQuery(data(context), "places", request), ...queryLinks(context.origin, "places", request), url: context.origin + commonsPath + "?places=" + encodeURIComponent(String(args.dataset_id)) };
    }),
    invoking: "Listing sites",
    invoked: "Listed sites",
  },
  {
    name: "query_history",
    title: "Read reviewed hospital history from the Data Commons",
    description: "Read reviewed changes at Delaware Valley hospital sites: closures, emergency, maternity and inpatient service changes, ownership, network and name changes. Each event separates announcements, service changes, last patients, provider terminations, property sales and contract successions as dated stages with their precision, lists original and receiving sites, competing evidence, the date evidence that each stage happened became public (knowable_from), any planned date announced in advance (planned, never evidence that it happened) and cited sources. Use as_of to see what had happened and was public on a date; summaries, notes and sources stay the full later record. Cite the event's citation and sources. Oversized pages return all event IDs as summaries. For stage details use event_id with the same as_of. Keep size fixed while paging.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        event_id: text("Exact event ID. May be combined with as_of and projection only.", 160),
        site: text("Roster site ID, such as pa:037201 (from the hospital coverage matrix).", 124),
        county: { type: "string", enum: Object.keys(commonsCounties), description: "Limit to one regional county FIPS code." },
        service: { type: "string", enum: Object.keys(serviceLabels), description: "Only events with a stage for this service." },
        category: { type: "string", enum: Object.keys(categoryLabels), description: "Event category." },
        stage: { type: "string", enum: Object.keys(stageLabels), description: "Only events with a stage of this kind." },
        as_of: { type: "string", pattern: dayPattern, description: "YYYY-MM-DD. Only stages that had happened or begun, with public evidence, by this date count (as_of_public); a plan or a date range alone never does. Each stage gets as_of_state." },
        date_from: { type: "string", pattern: datePattern, description: "YYYY, YYYY-MM or YYYY-MM-DD. Stages reaching this date or later." },
        date_to: { type: "string", pattern: datePattern, description: "YYYY, YYYY-MM or YYYY-MM-DD. Stages starting by this date." },
        page: { type: "integer", description: "Page number.", minimum: 1, maximum: 1000 },
        size: { type: "integer", description: "Events per page. Default 10.", minimum: 1, maximum: 10 },
        projection: { type: "string", enum: ["full", "summary"], description: "Require full details or summaries. Omit to allow automatic summaries for oversized pages." },
      },
    },
    outputSchema: {
      type: "object",
      properties: {
        total: { type: "integer" }, next_page: { type: ["integer", "null"] },
        projection: { enum: ["summary", "full"] },
        events: { type: "array", items: {
          type: "object",
          properties: { event_id: { type: "string" }, title: { type: "string" }, citation: { type: "string" }, page: { type: "string" }, api: { type: "string" } },
          required: ["event_id", "title", "citation", "page", "api", "date_low", "date_high", "reviewed"],
        } },
      },
      oneOf: [
        { properties: { projection: { const: "full" }, events: { items: { required: ["stages", "sources"] } } } },
        { properties: { projection: { const: "summary" }, events: { items: { not: { required: ["stages"] } } } } },
      ],
      required: ["total", "events", "next_page", "projection"],
    },
    run: (args, context) => guarded(async () => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(args)) if (key !== "projection" && key !== "event_id") params.set(key, String(value));
      const base = context.origin + commonsApi + "/history";
      let fallback = base;
      let result: Awaited<ReturnType<typeof historyEvents>>;
      if (args.event_id !== undefined) {
        only(args, ["event_id", "as_of", "projection"]);
        const event = await historyEvent(data(context), String(args.event_id), context.origin, historyFilters(params).as_of);
        if (!event) throw new ToolError("No published history event has this ID.");
        result = { total: 1, page: 1, size: 1, events: [event], next_page: null };
        fallback = event.api + (params.size ? "?" + params : "");
      } else {
        params.set("size", String(args.size ?? 10));
        result = await historyEvents(data(context), historyFilters(params), context.origin);
        fallback += "?" + params;
      }
      const full = { ...result, projection: "full" };
      if (args.projection !== "summary" && (args.event_id || args.projection || bytes(full) <= limits.resultBytes)) return bounded(full, fallback);
      const events = result.events.map(({ event_id, title, date_low, date_high, reviewed, citation, page, api, as_of, as_of_note }) => ({
        event_id, title, date_low, date_high, reviewed, citation, page, api: api + (as_of ? "?as_of=" + as_of : ""), as_of, as_of_note,
      }));
      return bounded({ ...result, projection: "summary", events }, fallback);
    }),
    invoking: "Reading hospital history",
    invoked: "Read hospital history",
  },
  {
    name: "lookup_codes",
    title: "Look up billing codes from the region's hospital price files",
    description: "What a billing code in a Delaware Valley hospital price file means and whether it was valid when the file was published: HCPCS Level II, CPT (Restructured BETOS category only; CPT text is never given), MS-DRG, NDC with FDA product and RxNorm ingredient names, ICD10CM and ICD10PCS (CMS titles), APC, HIPPS and CMG (CMS rates and weights), TRIS-DRG (TRICARE CY2025 titles), and APR-DRG, RC and CDT (our own category labels only). Gives the outcome counts across files, validity dates, crosswalks and Medicare Part B payment limits. Give system and code for one code, or system with prefix to page through codes (continue with next_after).",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["system"],
      properties: {
        system: text("Code system, such as HCPCS, CPT, MS-DRG or NDC (11 digits, no hyphens).", 16),
        code: text("Exact code. Use with system alone.", 16),
        prefix: text("Only codes starting with this, such as J92.", 16),
        after: text("next_after from the previous page.", 16),
        size: { type: "integer", description: "Codes per page, 1 to 20.", minimum: 1, maximum: 20 },
      },
    },
    outputSchema: { type: "object", properties: { system: { type: "string" }, codes: { type: "array", items: { type: "object" } }, next_after: { type: ["string", "null"] } }, required: ["system", "codes"] },
    run: (args, context) => guarded(async () => {
      const system = encodeURIComponent(String(args.system));
      if (args.code !== undefined) {
        only(args, ["system", "code"]);
        const one = await codeMeanings(context, `/codes/${system}/${encodeURIComponent(String(args.code))}`);
        const { system: found, ...meaning } = one;
        return { system: String(found), codes: [meaning], next_after: null };
      }
      const params = new URLSearchParams({ system: String(args.system), size: String(args.size ?? 10) });
      for (const key of ["prefix", "after"]) if (args[key] !== undefined) params.set(key, String(args[key]));
      const page = await codeMeanings(context, "/codes?" + params) as { system: string; codes: Record<string, unknown>[]; next_after: string | null };
      return cursorPage({ system: page.system, codes: page.codes, next_after: page.next_after }, "codes", "code", context.origin + commonsApi + "/codes?" + params);
    }),
    invoking: "Looking up codes",
    invoked: "Looked up codes",
  },
  {
    name: "query_drug_prices",
    title: "Compare hospital drug prices with Medicare's payment",
    description: "Hospital prices for the region’s most-billed Medicare Part B drugs, expressed as ratios to Medicare’s payment limit for the same billing unit and quarter. A ratio of 1 equals the limit. Only when limit_basis is asp, 0.9434 represents ASP and 0.7311 represents ASP minus 22.5%. Do not use those references for AWP or an unknown basis. Omit arguments for an overview with regional medians for gross charges, cash prices and negotiated rates. The pooled negotiated median includes unstated plan types and excludes self-pay, Medigap, military, VA and other federal program lines. The commercial and other median also includes unstated plan types where a file’s rates are grouped. Use drug to page through hospital files for one code, with Part B limits, coinsurance, estimated cost and 340B status. Use drugs for up to 10 codes. Large comparisons return regional summaries and full_api for the complete JSON download. Supply drug and file together for the lines behind a hospital’s figures, or file alone for its header and every drug it lists. Never add charges and negotiated rates together. Acquisition costs are unknown.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        offset: offsetArgument,
        drug: text("HCPCS code of a drug in the set, such as J9271.", 16),
        file: text("Price file ID (16 hex characters), from a previous result.", 16),
        drugs: text("Up to 10 HCPCS codes separated by commas, such as J9271,J9299. Not with drug or file.", 120),
      },
    },
    outputSchema: { type: "object", properties: { ...offsetFields, projection: { type: "string" }, full_api: { type: "string" }, instructions: { type: "string" }, drugs: { type: "array", items: { type: "object" } }, files: { type: "array", items: { type: "object" } }, lines: { type: "array", items: { type: "object" } } } },
    run: (args, context) => guarded(async () => {
      if (args.drugs !== undefined && (args.drug !== undefined || args.file !== undefined)) throw new ToolError("Give drugs alone, or drug and file.");
      const drug = args.drug === undefined ? undefined : encodeURIComponent(String(args.drug));
      const file = args.file === undefined ? undefined : String(args.file);
      if (file && !/^[a-f0-9]{16}$/.test(file)) throw new ToolError("file must be a 16-character hexadecimal ID.");
      const path = args.drugs !== undefined ? "/drug-prices?drugs=" + encodeURIComponent(String(args.drugs))
        : drug ? `/drug-prices/${drug}${file ? "/" + file : ""}` : `/drug-prices${file ? "?file=" + file : ""}`;
      const body = await codeMeanings(context, path);
      // The overview's county medians and file index serve the page's filters; the drug list is the answer here.
      if (path === "/drug-prices") { delete body.by_county; delete body.files; }
      if (args.drugs !== undefined && Array.isArray(body.drugs) && bytes(body) > limits.resultBytes) {
        // A single nested file list can exceed the response budget. Retain
        // each code's regional ratios, billing units, quarters and limits.
        body.drugs = body.drugs.map(({ files, ...summary }) => ({ ...summary, files_omitted: files?.length ?? 0 }));
        body.projection = "regional";
        body.full_api = context.origin + commonsApi + path;
        body.instructions = "Download full_api for all hospital files as JSON. For one drug, call query_drug_prices with drug set to its code and follow next_offset using offset. Add file to inspect its payer lines.";
      }
      const list = (["lines", "files", "drugs"] as const).find((key) => Array.isArray(body[key]));
      return list ? arrayPage(body, list, Number(args.offset ?? 0), context.origin + commonsApi + path) : body;
    }),
    invoking: "Comparing drug prices",
    invoked: "Compared drug prices",
  },
  {
    name: "query_code_context",
    title: "Read public context for the region's drug prices",
    description: "Public context around the hospital drug prices: county population and Medicare enrollment, cancer burden, Medicare Geographic Variation, hospital drug cost-to-charge ratios, Medicare Advantage and Medicaid enrollment, the payer map, Medicare coinsurance and Medicare Advantage Part B drug cost-sharing, hospital quality, price-file listings and code outcome summaries. No section: the list of sections and their collections. section: its description. section and collection: a page of items (continue with next_after). Add key for one item.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        section: text("Section name from the list, such as county-population.", 64),
        collection: text("Collection name within the section, such as counties.", 200),
        key: text("Item key within the collection, such as 42101.", 200),
        after: text("next_after from the previous page.", 200),
        size: { type: "integer", description: "Items per page, 1 to 20.", minimum: 1, maximum: 20 },
      },
    },
    outputSchema: codeContextSchema,
    run: (args, context) => guarded(async () => {
      if (!args.section) only(args, []);
      else if (!args.collection) only(args, ["section"]);
      else if (args.key) only(args, ["section", "collection", "key"]);
      const params = new URLSearchParams();
      for (const key of ["section", "collection", "key", "after"]) if (args[key] !== undefined) params.set(key, String(args[key]));
      if (args.collection !== undefined && args.key === undefined) params.set("size", String(args.size ?? 10));
      const body = await codeMeanings(context, "/code-context" + (params.size ? "?" + params : ""));
      if (Array.isArray(body.items)) return cursorPage(body, "items", "key", context.origin + commonsApi + "/code-context?" + params);
      return body;
    }),
    invoking: "Reading price context",
    invoked: "Read price context",
  },
  {
    name: "search_commons",
    title: "Find hospitals, datasets, drugs and codes by name",
    description: "Use find_measures for measures and find_editions for dated answers with source files. Unfiltered searches may return related_editions separately from results. Search the Data Commons by name for datasets, hospitals and their campuses, price files, counties, 340B covered entities, drugs (brand, generic or HCPCS) and the public titles of billing codes (ICD-10, HCPCS, MS-DRG, HIPPS, CMG, TRICARE DRG, NDC products; never CPT text). Each result has an id and an href for the next tool: get_hospital for hospitals, query_340b for covered entities, query_drug_prices for drugs, lookup_codes for codes.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["q"],
      properties: {
        q: text("Words to find, such as 'jefferson abington', 'keytruda' or 'heart failure'.", 200),
        kind: { type: "string", description: "Limit to one kind.", enum: ["hospital", "price-file", "county", "340b-entity", "drug", "code", "dataset"] },
        county: { type: "string", description: "One of the nine Delaware Valley counties.", enum: countyNames },
        size: { type: "integer", description: "Results, 1 to 20.", minimum: 1, maximum: 20 },
      },
    },
    outputSchema: { type: "object", required: ["results"], properties: {
      results: { type: "array", items: { type: "object" } },
      related_editions: { type: "array", maxItems: 3,
        description: "Independent dated questions, with a small CSV at table.url. Check the scope and year before using a row.",
        items: { type: "object", required: ["id", "edition", "question", "scope", "url", "api", "table"] } },
    } },
    run: (args, context) => guarded(async () => {
      if (args.kind === "code" && args.county) throw new ToolError("Billing codes have no county filter. Omit county.");
      const params = new URLSearchParams({ q: String(args.q), size: String(args.size ?? 10) });
      for (const key of ["kind", "county"]) if (args[key] !== undefined) params.set(key, String(args[key]));
      return unified(context, "/search?" + params);
    }),
    invoking: "Searching the Data Commons",
    invoked: "Searched the Data Commons",
  },
  {
    name: "get_hospital",
    title: "Read everything the Data Commons holds for one hospital",
    description: "One hospital's card from any identifier: CCN (390174), facility:<CCN>, a price-file id, a campus id, a 340B id or a name found with search_commons. The card gives identity and campuses, price files with drug-price ratios, 340B status (registrations, contract pharmacies, DSH percentage, audits, remedy), quality, the record count for every source, and links to every related route. list=contract-pharmacies pages its 340B contract pharmacies instead.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["id"],
      properties: {
        id: text("Any identifier for the hospital.", 120),
        list: { type: "string", description: "contract-pharmacies to page its 340B contract pharmacies.", enum: ["contract-pharmacies"] },
        status: { type: "string", description: "With list: active, ended or future contracts.", enum: ["active", "ended", "future"] },
        after: text("next_after from the previous page.", 200),
        size: { type: "integer", description: "With list: rows per page, 1 to 20.", minimum: 1, maximum: 20 },
      },
    },
    outputSchema: hospitalSchema,
    run: (args, context) => guarded(async () => {
      if (!args.list) only(args, ["id"]);
      const path = "/hospitals/" + encodeURIComponent(String(args.id)) + (args.list ? "/" + args.list : "");
      const params = new URLSearchParams();
      if (args.list) params.set("size", String(args.size ?? 10));
      for (const key of ["status", "after"]) if (args.list && args[key] !== undefined) params.set(key, String(args[key]));
      return unified(context, path + (params.size ? "?" + params : ""));
    }),
    invoking: "Reading the hospital",
    invoked: "Read the hospital",
  },
  {
    name: "query_340b",
    title: "Read 340B drug pricing program data for the region",
    description: "The 340B program in the nine-county region. view=overview: registrations, contract pharmacies, Medicaid carve-in and audits with trends, by county and by year. Use contract_network where available to exclude reversed dates. The flat status counts include them. Missing notice dates may reflect unread text. view=dsh: hospitals against the 11.75% DSH threshold. view=events: HRSA audits, hospital disclosures, Medicare remedy payments and policy items, ordered by year with exact days first and undated items last (kind, county, subject_id). A multi-hospital disclosure appears once and retains its reported scope and amount. view=entity with id: one covered entity (hospital CCN or 340B id). 340B ceiling prices are confidential and never available.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["view"],
      properties: {
        view: { type: "string", description: "What to read.", enum: ["overview", "dsh", "events", "entity"] },
        id: text("With view=entity: a CCN, facility:<CCN>, a 340B id or hrsa-340b:<id>.", 120),
        subject_id: text("With view=events, use a reporting subject ID or a disclosure's linked facility:<CCN>. County and hospital must match the same link.", 120),
        kind: { type: "string", description: "With view=events: one kind.", enum: ["audit", "disclosure", "remedy", "policy"] },
        county: { type: "string", description: "One of the nine Delaware Valley counties.", enum: countyNames },
        after: text("next_after from the previous page.", 200),
        size: { type: "integer", description: "With view=events: rows per page, 1 to 20.", minimum: 1, maximum: 20 },
      },
    },
    outputSchema: programSchema,
    run: (args, context) => guarded(async () => {
      const params = new URLSearchParams();
      if (args.county !== undefined) params.set("county", String(args.county));
      if (args.view === "entity") {
        only(args, ["view", "id"]);
        if (args.id === undefined) throw new ToolError("Give id with view=entity.");
        return unified(context, "/340b/entities/" + encodeURIComponent(String(args.id)));
      }
      if (args.view === "events") {
        only(args, ["view", "kind", "county", "subject_id", "size", "after"]);
        params.set("size", String(args.size ?? 10));
        for (const key of ["kind", "subject_id", "after"]) if (args[key] !== undefined) params.set(key, String(args[key]));
        return unified(context, "/340b/events?" + params);
      }
      only(args, args.view === "dsh" ? ["view"] : ["view", "county"]);
      return unified(context, (args.view === "dsh" ? "/340b/dsh" : "/340b") + (params.size ? "?" + params : ""));
    }),
    invoking: "Reading 340B data",
    invoked: "Read 340B data",
  },
  {
    name: "query_hospital_prices",
    title: "Read hospital standard charge files",
    description: "Browse hospital price transparency files. Start with {} or filter by q, county or access. Repeat filters and directory_sha256 with offset=next_offset until next_offset is null. Restart on change. Check locations. A reporting_number match can cover another campus. Cite links.page at the Desk origin and the publisher link when available. Posted charges can differ from your bill. Supply file for a summary, file with browse=codes for billing codes, or file with code for source rows. For ratios to Medicare limits use query_drug_prices.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        county: { type: "string", description: "One of the nine Delaware Valley counties.", enum: countyNames },
        q: text("Hospital name, publisher, listed location or file ID. Adds verified links to indexed files as in REST include_linked=1. Publisher listings use literal search.", 160),
        access: { type: "string", description: "Indexed charges, non-indexed publisher listings or files with drug prices.", enum: ["indexed", "publisher", "drugs"] },
        offset: offsetArgument,
        directory_sha256: { type: "string", description: "Use the directory fingerprint from the first page to detect changes.", pattern: sha256Pattern },
        file: text("Price file ID (16 hex characters) from the directory.", 16),
        sha256: { type: "string", description: "With file, pin this request to its individual sha256 from the directory.", pattern: sha256Pattern },
        browse: { type: "string", description: "With file: codes to list its billing codes.", enum: ["codes"] },
        code: text("With file: an exact billing code as the file writes it, such as 99213 or J9271.", 64),
        page: { type: "integer", description: "With browse=codes: 0-based page.", minimum: 0, maximum: 10000 },
      },
    },
    outputSchema: priceSchema,
    run: (args, context) => guarded(async () => {
      const params = new URLSearchParams();
      if (!args.file) only(args, ["county", "q", "access", "offset", "directory_sha256"]);
      else if (args.browse) only(args, ["file", "sha256", "browse", "page"]);
      else only(args, ["file", "sha256", "code"]);
      for (const key of ["file", "sha256", "browse", "code", "page", "q", "access"]) if (args[key] !== undefined) params.set(key, String(args[key]));
      if (args.county !== undefined) {
        const fips = Object.keys(commonsCounties).find((f) => commonsCounties[f] === args.county);
        if (fips) params.set("county", fips);
      }
      if (args.code !== undefined) params.set("size", "10");
      if (args.q !== undefined) params.set("include_linked", "1");
      if (Number(args.offset) > 0 && args.directory_sha256 === undefined)
        throw new ToolError("Repeat directory_sha256 from the first page when continuing with offset.");
      const response = await hospitalPricesApi(data(context), params);
      const body = await response.json() as Record<string, unknown>;
      if (response.status !== 200) throw new ToolError(String(body.message ?? body.error ?? "No answer."));
      const fallback = context.origin + commonsApi + "/hospital-prices?" + params;
      if (body.mode !== "files") return bounded(body, fallback);
      const files = body.files as unknown[];
      const digest = await priceDirectoryRevision(files);
      if (args.directory_sha256 !== undefined && args.directory_sha256 !== digest)
        throw new ToolError("The filtered price directory changed. Restart with the original filters and no offset or fingerprint.");
      return arrayPage({ ...body, total: files.length, directory_sha256: digest, offset: 0, next_offset: null, truncated: false },
        "files", Number(args.offset ?? 0), fallback);
    }),
    invoking: "Reading hospital price files",
    invoked: "Read hospital price files",
  },
];
const dataDefinitions = definitions(dataTools);

function validate(schema: InputSchema, input: unknown): Args {
  if (input === undefined) input = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ToolError("Arguments must be an object.");
  const args: Args = {};
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    const rule = Object.hasOwn(schema.properties, key) && schema.properties[key];
    if (!rule) throw new ToolError(`Unknown argument "${key.slice(0, 40)}". Allowed: ${Object.keys(schema.properties).join(", ") || "none"}.`);
    if (raw === "" && ["period", "sex", "race", "age", "other"].includes(key)) {
      if (schema.properties.blank_policy && String((input as Args).blank_policy).trim().toLowerCase() === "exact") args[key] = "";
      continue;
    }
    if (raw == null || (typeof raw === "string" && !raw.trim())) throw new ToolError(`${key} cannot be blank. Omit it for no filter.`);
    if (rule.type === "integer") {
      const value = typeof raw === "string" && /^\d{1,9}$/.test(raw) ? Number(raw) : raw;
      if (typeof value !== "number" || !Number.isInteger(value) || value < rule.minimum! || value > rule.maximum!) {
        throw new ToolError(`${key} must be a whole number from ${rule.minimum} to ${rule.maximum}. Narrow the search with filters to reach later records.`);
      }
      args[key] = value;
      continue;
    }
    if (typeof raw !== "string") throw new ToolError(`${key} must be a string.`);
    const value = raw.trim();
    if (rule.maxLength && value.length > rule.maxLength) throw new ToolError(`${key} must be at most ${rule.maxLength} characters.`);
    if (rule.enum) {
      const match = rule.enum.find((option) => option.toLowerCase() === (key === "county" ? value.toLowerCase().replace(/ county$/, "") : value.toLowerCase()));
      if (!match && key === "kind" && schema.properties.q && rule.enum.includes("dataset")) throw new ToolError(`kind must be one of: ${rule.enum.join(", ")}. For measures use find_measures with query. For datasets use ${commonsApi}/datasets.`);
      if (!match) throw new ToolError(`${key} must be one of: ${rule.enum.join(", ")}.`);
      args[key] = match;
      continue;
    }
    if (rule.pattern === sha256Pattern && !new RegExp(sha256Pattern).test(value))
      throw new ToolError(`${key} must be a 64-character lowercase hexadecimal digest.`);
    if ((rule.pattern === datePattern || rule.pattern === dayPattern) && (!dateBound(value) || (rule.pattern === dayPattern && value.length !== 10)
      || (value.length === 10 && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) !== value))) {
      throw new ToolError(`${key} must be a date written as ${rule.pattern === dayPattern ? "YYYY-MM-DD" : "YYYY, YYYY-MM or YYYY-MM-DD"}.`);
    }
    if (value) args[key] = value;
  }
  for (const key of schema.required ?? []) if (args[key] === undefined) throw new ToolError(`${key} is required.`);
  for (const key of ["date", "added"]) {
    const from = args[key + "_from"], to = args[key + "_to"];
    if (from && to && String(from) > String(to) + "~") throw new ToolError(`${key}_from must not be after ${key}_to.`);
  }
  return args;
}

async function api(context: ToolContext, path: string) {
  const response = await servePublicDirectory(
    new Request(context.origin + path),
    context.db,
    context.origin,
    undefined,
    undefined,
    context.publicationsEnabled,
  );
  if (response.status === 503) throw new Unavailable();
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

const clip = (value: unknown, length: number) => {
  const string = typeof value === "string" ? value.trim() : "";
  return string.length > length ? string.slice(0, length - 1).trimEnd() + "…" : string;
};
const present = <T extends Record<string, unknown>>(record: T) =>
  Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && !value.length)),
  ) as Partial<T>;
const institutionName = (refs: Institution[], id: string) => refs.find((ref) => ref.id === id)?.name ?? id;

type ApiListing =
  | { kind: "project"; record: Record<string, any> }
  | { kind: "publication"; record: Publication }
  | { kind: "study"; record: ClinicalStudy }
  | { kind: "dataset"; record: Dataset }
  | { kind: "regional-data"; record: PublicRegionalData };
function summarize(item: ApiListing, context: ToolContext, refs: Institution[], args: Args = {}) {
  if (item.kind === "regional-data") {
    const d = item.record;
    return present({
      ...d,
      kind: item.kind,
      url: context.origin + regionalDataPath(d.id),
      resource_url: d.url,
      summary: clip(d.summary, 300),
      dates: present({ publisher_updated: d.publisher_updated ?? undefined, added: d.added, checked: d.checked }),
    });
  }
  if (item.kind === "dataset") {
    const d = item.record;
    return present({
      id: d.id,
      kind: item.kind,
      title: d.title,
      url: context.origin + datasetPath(d.id),
      label: d.label,
      connection: clip(d.connection, 300),
      summary: clip(d.summary, 300),
      topic: d.topic,
      institutions: d.institutions.map((id) => institutionName(refs, id)),
      counties: d.counties,
      dates: present({ released: d.released ?? undefined, added: d.added }),
      type: dataTypeLabel(d.data_type, true),
      repository: d.repository,
      access: accessLevels[d.access]?.name,
      how_to_use: datasetUseGuidance(d),
    });
  }
  if (item.kind === "study") {
    const s = item.record;
    return present({
      id: s.id,
      kind: item.kind,
      title: s.title,
      url: context.origin + studyPath(s.id),
      label: s.label,
      connection: s.connection,
      institutions: s.institutions.map((id) => institutionName(refs, id)),
      counties: s.counties,
      dates: present({ last_updated: s.last_updated ?? undefined, added: s.added }),
      type: registryLabel(s.type),
      status: registryLabel(s.status),
      overall_status: registryLabel(s.status),
      source_checked: s.checked,
      stale_recruiting: s.stale_recruiting || undefined,
      // The listings API pairs the site, county and recruiting status. Mixed-kind
      // county searches only have a directory facet, so scope their sites here.
      matching_sites: (s.matching_sites ?? s.sites.filter(site => !args.county || site.county === args.county))
        .map(site => ({ display_name: siteName(site), city: site.city, state: site.state, zip: site.zip, county: site.county, status: site.status ?? null })),
      sponsor: s.sponsor,
      enrollment: s.enrollment ?? undefined,
    });
  }
  if (item.kind === "publication") {
    const p = item.record;
    return present({
      id: p.id,
      kind: item.kind,
      title: publicationTitle(p),
      url: context.origin + pubPath(p.id),
      label: p.label,
      connection: clip(p.connection, 300),
      topic: p.topic,
      institutions: p.institutions.map((id) => institutionName(refs, id)),
      counties: p.counties,
      dates: present({ published: p.published, added: p.added }),
      type: p.type,
      venue: p.venue,
      retracted: p.retracted || undefined,
    });
  }
  const p = item.record;
  return present({
    id: p.id,
    kind: item.kind,
    title: p.name,
    url: context.origin + projectPath({ id: p.id }),
    label: p.label,
    connection: clip(p.connection, 300),
    summary: clip(p.purpose, 300),
    topic: p.topic,
    institutions: [p.institution].filter(Boolean),
    counties: [p.county].filter(Boolean),
    dates: present({ pushed: p.pushed, added: p.added }),
    how_to_use: softwareUseGuidance({ code: p.code ?? "", language: p.language, license: p.license, readmeUrl: p.readmeUrl, citationUrl: p.citationUrl }),
  });
}

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
/** Code meanings, drug prices and context: the same answers as /api/data/v1, as tool results. */
async function codeMeanings(context: ToolContext, path: string) {
  const { status, body } = await codeMeaningsData(data(context), path, context.origin);
  if (status === 400 || status === 404 || status === 503) throw new ToolError(String(body.message ?? "No answer."));
  if (status !== 200) throw new ToolError("The data commons could not answer. Try again shortly.");
  return body;
}

/** The unified layer: an identifier that names several entities comes back as the choices, not an error. */
async function unified(context: ToolContext, path: string) {
  const { status, body } = await unifiedData(data(context), path, context.origin);
  if (status === 300) return body;
  if (status === 400 || status === 404 || status === 503) throw new ToolError(String(body.message ?? "No answer."));
  if (status !== 200) throw new ToolError("The data commons could not answer. Try again shortly.");
  return body;
}

function only(args: Args, allowed: string[]) {
  const unexpected = Object.keys(args).filter(key => !allowed.includes(key));
  if (unexpected.length) throw new ToolError(`Remove ${unexpected.join(", ")} for this lookup. Allowed arguments: ${allowed.join(", ") || "none"}.`);
}

function bounded<T>(result: T, fallback: string): T {
  if (bytes(result) > limits.resultBytes) throw new ToolError(`The complete result exceeds ${limits.resultBytes} bytes. Read the full response at ${fallback}`);
  return result;
}

// Only cursor-based results may shorten a page. Measure the final cursor and links too.
function cursorPage(result: Record<string, unknown>, list: string, key: string, fallback: string) {
  const entries = result[list] as Record<string, unknown>[];
  if (bytes(result) <= limits.resultBytes) return result;
  for (let n = entries.length - 1; n > 0; n--) {
    const next_after = String(entries[n - 1]![key]);
    const page = { ...result, [list]: entries.slice(0, n), next_after, truncated: true };
    if ("next" in result) {
      const url = new URL(fallback);
      url.searchParams.set("after", next_after);
      Object.assign(page, { next: url.href });
    }
    if (bytes(page) <= limits.resultBytes) return page;
  }
  return bounded(result, fallback);
}

function arrayPage(body: Record<string, unknown>, list: string, offset: number, fallback: string, max = Infinity) {
  const entries = body[list] as unknown[];
  if (!offset && entries.length <= max && bytes(body) <= limits.resultBytes) return body;
  if (offset >= entries.length) throw new ToolError("No items at this offset. Restart without offset.");
  let low = offset, high = Math.min(entries.length, offset + max);
  const page = (end: number) => ({ ...body, [list]: entries.slice(offset, end), offset, truncated: end < entries.length, next_offset: end < entries.length ? end : null });
  while (low < high) {
    const end = Math.ceil((low + high) / 2);
    if (bytes(page(end)) > limits.resultBytes) high = end - 1;
    else low = end;
  }
  return bounded(page(Math.max(offset + 1, low)), fallback);
}

async function refsFor(context: ToolContext): Promise<Institution[]> {
  if (!context.publicationsEnabled) return [];
  try {
    return await institutionRefs(context.db!);
  } catch {
    throw new Unavailable();
  }
}

async function search(args: Args, context: ToolContext, browse = "/discover/works") {
  const params = new URLSearchParams();
  if ((args.site || args.local_recruiting) && args.kind !== "study") throw new ToolError("Use kind=study with site or local_recruiting.");
  const names = { query: "q", sort: "sort" } as Record<string, string>;
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
    params.set(names[key] ?? key, key === "sort" ? { added: "added", date: "activity", title: "name" }[String(value)]! : String(value));
  }
  const { status, body } = await api(context, "/api/directory/listings?" + params);
  if (status !== 200) throw new Unavailable();
  const refs = await refsFor(context);
  const listings = body.listings as ApiListing[];
  if ((args.local_recruiting || args.site) && listings.some(item => item.kind !== "study" || !item.record.matching_sites?.length)) {
    throw new ToolError("The directory could not confirm a matching local study site. No records were returned.");
  }
  const results = listings.map((item) => summarize(item, context, refs, args));
  // The project-only fallback has no date index. Refuse to present unfiltered records as filtered.
  // The source date is the one the directory's activity index holds for each kind.
  const within = (value: string | undefined, key: string) =>
    (!args[key + "_from"] || (!!value && value >= String(args[key + "_from"]))) &&
    (!args[key + "_to"] || (!!value && value <= args[key + "_to"] + "~"));
  type Dates = { published?: string; pushed?: string; last_updated?: string; released?: string; publisher_updated?: string; added?: string };
  const dated = (r: { dates?: object }) => (r.dates ?? {}) as Dates;
  const sourceDate = (d: Dates) => d.published ?? d.pushed ?? d.last_updated ?? d.released ?? d.publisher_updated;
  if (!results.every((r) => within(dated(r).added, "added") && within(sourceDate(dated(r)), "date"))) {
    throw new ToolError("Date filters are unavailable right now. Search again without date_from, date_to, added_from, added_to or since.");
  }
  const view = new URLSearchParams(params);
  if (browse !== "/discover/works") view.delete("sort");
  const page = {
    results,
    page: body.page as number,
    page_size: limits.pageSize,
    total_pages: body.total_pages as number,
    total_records: body.record_total as number,
    ...(body.total_is_lower_bound ? { total_is_lower_bound: true } : { total_works: body.total as number }),
    browse_url: context.origin + browse + (view.size ? "?" + view : ""),
  };
  if (bytes(page) <= limits.resultBytes) return page;
  const compact = { ...page, compact: true, results: results.map((row) => {
    if (row.kind === "regional-data") return row;
    const { id, kind, title, url, label, dates, overall_status, matching_sites, source_checked, stale_recruiting } = row as Record<string, unknown>;
    return { id, kind, title, url, label, dates, overall_status, matching_sites, source_checked, stale_recruiting };
  }) };
  return bounded(compact, context.origin + "/api/directory/listings?" + params);
}

function recordId(value: string, origin: string) {
  let id = value.trim();
  if (/^https?:\/\//i.test(id)) {
    let url: URL;
    try {
      url = new URL(id);
    } catch {
      throw new ToolError("id is not a valid URL.");
    }
    const match = /^\/discover\/(work|publication|study|dataset|regional-data)\/([^/]+)\/?$/.exec(url.pathname);
    if (!["thevalleydesk.org", "www.thevalleydesk.org", new URL(origin).hostname].includes(url.hostname) || !match) {
      throw new ToolError("fetch reads thevalleydesk.org record URLs and directory ids only.");
    }
    try {
      id = decodeURIComponent(match[2]);
    } catch {
      throw new ToolError("id is not a valid URL.");
    }
    return { id, dataset: match[1] === "dataset", regional: match[1] === "regional-data" };
  }
  return { id, dataset: false, regional: false };
}

async function fetchRecord(value: string, context: ToolContext) {
  const named = recordId(value, context.origin);
  const id = named.id;
  if (named.regional || regionalDataId.test(id)) {
    // The detail API checks visibility and removals in the same snapshot. A
    // separate visibility probe could mistake a busy import for an absent ID.
    if (!regionalDataId.test(id)) throw new ToolError("No directory record has this id. Use search to find records and their ids.");
    if (!context.db) throw new Unavailable();
    const { status, body } = await api(context, regionalDataApi + "/" + encodeURIComponent(id));
    if (status === 410) throw new ToolError("This record has been removed from the directory.");
    if (status !== 200) throw new ToolError("No directory record has this id. Use search to find records and their ids.");
    const d = body.regional_data as PublicRegionalData;
    const url = context.origin + regionalDataPath(d.id);
    const metadata = { ...d, kind: "regional-data" };
    return { id: d.id, title: d.title, text: plain(d.title, url, metadata), url, metadata };
  }
  const project = /^[1-9][0-9]{0,19}$/.test(id);
  const study = studyId.test(id);
  // A bare DOI can name a publication or a deposited dataset: the publication is tried first.
  let dataset = named.dataset || (datasetId.test(id) && !id.startsWith("doi:"));
  let { status, body } = await api(
    context,
    (project ? "/api/directory/projects" : study ? studiesApi : dataset ? datasetsApi : "/api/directory/publications") + "/" + encodeURIComponent(id),
  );
  if (status === 404 && !dataset && !named.dataset && datasetId.test(id)) {
    const retry = await api(context, datasetsApi + "/" + encodeURIComponent(id));
    if (retry.status !== 404) ({ status, body } = retry), (dataset = true);
  }
  if (status === 410) throw new ToolError("This record has been removed from the directory.");
  if (status !== 200) throw new ToolError("No directory record has this id. Use search to find records and their ids.");
  if (dataset) {
    const d = body.dataset as Dataset;
    const summary = summarize({ kind: "dataset", record: d }, context, await refsFor(context));
    const url = context.origin + datasetPath(d.id);
    const metadata = present({
      ...summary,
      connection_source: d.source,
      source_checked: d.checked,
      repository_url: d.url,
      accessions: d.accessions.slice(0, 20),
      size: d.size ?? undefined,
      format: d.format ?? undefined,
      license: d.license ?? undefined,
      papers: d.papers.slice(0, 10),
      how_to_use: datasetUseGuidance(d),
    });
    return { id: d.id, title: d.title, text: plain(d.title, url, metadata), url, metadata };
  }
  if (study) {
    const s = body.study as ClinicalStudy;
    const summary = summarize({ kind: "study", record: s }, context, await refsFor(context));
    const url = context.origin + studyPath(s.id);
    const metadata = present({
      ...summary,
      connection_source: s.source,
      first_posted: s.first_posted,
      source_checked: s.checked,
      conditions: s.conditions.slice(0, 20),
      sites: s.sites.map((site) => ({ ...site, facility: siteName(site), display_name: siteName(site) })),
      sites_here: s.sites.length,
      sites_total: s.sites_total,
      countries_total: s.countries_total,
      collaborators: s.collaborators,
      ages: s.age,
      sex: s.sex,
      healthy_volunteers: s.healthy_volunteers ?? undefined,
      interventions: s.interventions,
      design: s.design,
      start: s.start ?? undefined,
      primary_completion: s.primary_completion ?? undefined,
      completion: s.completion ?? undefined,
      why_stopped: s.why_stopped ?? undefined,
      has_results: s.has_results,
      conditions_mesh: s.conditions_mesh,
      primary_outcomes: s.primary_outcomes,
      stale_recruiting: s.stale_recruiting || undefined,
      topic: s.topic ?? undefined,
      topic_assigned_by: s.topic_assigned_by ?? undefined,
    });
    return { id: s.id, title: s.title, text: plain(s.title, url, metadata), url, metadata };
  }
  if (project) {
    const p = body.project as Record<string, any>;
    const url = context.origin + projectPath({ id: p.id });
    const metadata = present({
      kind: "project",
      label: p.label,
      connection: p.connection,
      connection_source: p.source,
      summary: p.purpose,
      topic: p.topic,
      institutions: [p.institution].filter(Boolean),
      counties: [p.county].filter(Boolean),
      dates: present({ pushed: p.pushed, added: p.added }),
      source_checked: p.checked,
      code: p.code,
      how_to_use: softwareUseGuidance({ code: p.code ?? "", language: p.language, license: p.license, readmeUrl: p.readmeUrl, citationUrl: p.citationUrl }),
      homepage: p.homepage,
      lab: p.lab,
      language: p.language,
      license: p.license,
      stars: p.stars,
      archived: p.archived,
      tags: (p.topics ?? []).slice(0, 20),
      papers: (p.papers ?? []).slice(0, 10).map((paper: Record<string, unknown>) => present(paper)),
    });
    return { id: p.id, title: p.name, text: plain(p.name, url, metadata), url, metadata };
  }
  const p = body.publication as Publication;
  const refs = await refsFor(context);
  const url = context.origin + pubPath(p.id);
  const metadata = present({
    kind: "publication",
    label: p.label,
    connection: p.connection,
    connection_source: p.source,
    type: p.type,
    venue: p.venue,
    topic: p.topic,
    subject_headings: (p.terms ?? []).slice(0, 40),
    author_keywords: (p.keywords ?? []).slice(0, 20),
    funders: (p.funders ?? []).slice(0, 20),
    citations: p.citations,
    notices: p.notices,
    institutions: p.institutions.map((ref) => institutionName(refs, ref)),
    counties: p.counties,
    dates: present({ published: p.published, added: p.added }),
    source_checked: p.checked,
    retracted: p.retracted || undefined,
    publication_url: p.url,
    open_access_url: p.open_access?.url,
    byline: p.authors.slice(0, limits.bylineNames).map((author) => author.name),
    author_count: p.author_count,
    projects: p.projects.map((pid) => context.origin + projectPath({ id: pid })),
    preprint_of: p.preprint_of ? context.origin + pubPath(p.preprint_of) : undefined,
    published_as: p.published_as ? context.origin + pubPath(p.published_as) : undefined,
  });
  const title = publicationTitle(p);
  return { id: p.id, title, text: plain(title, url, metadata), url, metadata };
}

function plain(title: string, url: string, metadata: Record<string, unknown>) {
  const line = (value: unknown): string =>
    Array.isArray(value)
      ? value.map(line).join("; ")
      : value && typeof value === "object"
        ? Object.entries(value).map(([key, item]) => `${key} ${line(item)}`).join(", ")
        : String(value);
  return [title, url, ...Object.entries(metadata).map(([key, value]) => `${key.replaceAll("_", " ")}: ${line(value)}`)].join("\n");
}

type Count = { field: string; value: string; n: number; name?: string | null };
const memo = new WeakMap<object, { at: number; counts: Count[] }>();

async function facets(context: ToolContext) {
  const now = context.now ?? new Date();
  const { db, origin } = context;
  let removed: Set<string>;
  let refs: Institution[] = [];
  let counts: Count[] | undefined;
  let regionalCounts: Count[] = [];
  try {
    removed = await removalIds(db);
    // Read through the visibility view on every call so unreadable removal state fails closed
    // even while the aggregate counts below are memoized.
    if (context.publicationsEnabled && (await rows(db!, "SELECT id FROM research_visible WHERE kind='publication' LIMIT 1")).length) {
      refs = await institutionRefs(db!);
      const cached = memo.get(db!);
      counts = cached && now.getTime() - cached.at < limits.facetMemoMs ? cached.counts : undefined;
      if (!counts) {
        counts = await rows<Count>(
          db!,
          "SELECT f.field field,f.value value,count(*) n FROM research_facets f JOIN research_visible v ON v.id=f.id WHERE v.kind<>'regional-data' AND f.field IN ('institution','topic','county') GROUP BY f.field,f.value",
        );
        memo.set(db!, { at: now.getTime(), counts });
      }
    }
    // Regional counts must never come from the memo: visibility and removals can change immediately.
    if (await regionalDataEnabled(db)) {
      // Read the small regional-data kind before probing its visibility and facets.
      regionalCounts = await rows<Count>(db!,
        `SELECT f.field,f.value,count(*) n,CASE WHEN f.field='topic' THEN max(json_extract(v.record,'$.topic')) END name
         FROM research_listings l INDEXED BY research_kind
         CROSS JOIN research_visible v ON v.id=l.id
         CROSS JOIN research_facets f ON f.id=l.id
         WHERE l.kind='regional-data' AND f.field IN ('institution','topic','county')
         GROUP BY f.field,f.value`);
    }
    if (counts) {
      counts = counts.map((row) => ({ ...row }));
      for (const regional of regionalCounts) {
        const existing = counts.find((row) => row.field === regional.field && row.value === regional.value);
        if (existing) existing.n += regional.n;
        else counts.push(regional);
      }
    }
  } catch {
    throw new Unavailable();
  }
  const byCount = <T extends { name: string; listings: number }>(list: T[]) =>
    list.sort((a, b) => b.listings - a.listings || a.name.localeCompare(b.name, "en"));
  const page = (field: string, slug: string) => origin + "/discover/" + field + "/" + encodeURIComponent(slug);
  const { catalog } = await readProjectCatalog(db!, (await dataVersion(db, origin))?.projectRevision);
  if (!counts) {
    const home = catalog.home(removed, now);
    const list = (kind: "institution" | "topic" | "county", values: { name: string; count: number }[]) =>
      byCount(values.map(({ name, count }) => ({ name, url: origin + catalog.entityHref(kind, name), listings: count })));
    const known = new Map(home.counties.map((county) => [county.name, county.count]));
    const institutions = list("institution", home.institutions);
    const topics = list("topic", home.topics);
    const countyList = counties.map(({ name, state }) => ({ name, state, url: page("county", facetSlug(name)), listings: known.get(name) ?? 0 }));
    const options = optionsFor(catalog, removed, refs);
    for (const regional of regionalCounts) {
      const kind = regional.field as "institution" | "topic" | "county";
      const entries = kind === "institution" ? institutions : kind === "topic" ? topics : countyList;
      const url = page(kind, regional.value);
      const existing = entries.find((entry) => entry.url === url);
      if (existing) existing.listings += regional.n;
      else if (kind !== "county") entries.push({ name: options[kind].get(regional.value) ?? regional.name ?? regional.value, url, listings: regional.n });
    }
    return {
      institutions: byCount(institutions),
      topics: byCount(topics),
      counties: countyList,
    };
  }
  const count = (field: string, slug: string) => counts!.find((row) => row.field === field && row.value === slug)?.n ?? 0;
  const options = optionsFor(catalog, removed, refs);
  const named = new Set(refs.map((ref) => ref.id));
  const institutions = byCount([
    ...refs.map((ref) => ({
      id: ref.id,
      name: ref.name,
      also_known_as: ref.aliases.slice(0, 5),
      counties: [...new Set(ref.sites.map((site) => site.county))],
      url: page("institution", ref.id),
      listings: count("institution", ref.id),
    })),
    ...counts
      .filter((row) => row.field === "institution" && !named.has(row.value))
      .map((row) => ({ id: row.value, name: options.institution.get(row.value) ?? row.value, url: page("institution", row.value), listings: row.n })),
  ]);
  return {
    institutions: institutions.map((entry) => present(entry)),
    topics: byCount(
      counts
        .filter((row) => row.field === "topic")
        .map((row) => ({ name: options.topic.get(row.value) ?? row.name ?? row.value, url: page("topic", row.value), listings: row.n })),
    ),
    counties: counties.map(({ name, state }) => ({ name, state, url: page("county", facetSlug(name)), listings: count("county", facetSlug(name)) })),
  };
}

export async function callTool(name: string, input: unknown, context: ToolContext) {
  const tool = tools.find((candidate) => candidate.name === name) ?? dataTools.find((candidate) => candidate.name === name);
  const failure = (message: string) => ({ content: [{ type: "text", text: message }], isError: true });
  try {
    // Only kind-bearing tools need a visibility lookup for input validation.
    if (!tool || (dataTools.includes(tool) && !context.dataDb)) throw new ToolError(`Unknown tool "${name}".`);
    const override = enabledSchemas.get(name);
    const kind = (input as { kind?: unknown } | null)?.kind;
    const regional = typeof kind === "string" && kind.trim().toLowerCase() === "regional-data";
    const schema = override?.properties.kind === regionalKind && await regionalDataEnabled(context.db, regional) ? override : tool.inputSchema;
    const structuredContent = await tool.run(validate(schema, input), context);
    return { content: [{ type: "text", text: JSON.stringify(structuredContent) }], structuredContent, isError: false };
  } catch (error) {
    if (error instanceof ToolError) return failure(error.message);
    if (tool && dataTools.includes(tool)) return failure("The Data Commons is temporarily unavailable. No records were returned. Try again later.");
    // Fail closed: no record data leaves the server when removals or the index cannot be read.
    return failure("The directory is temporarily unavailable. No records were returned. Try again in a few minutes.");
  }
}
