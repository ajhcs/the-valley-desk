import { commonsApi, commonsPath, findMeasures, query as commonsQuery, type CommonsDb } from "../data/commons";
import { reviewedRecords, reviewSources } from "../data/commons-records";
import { categoryLabels, historyEvent, historyEvents, historyFilters, serviceLabels, stageLabels } from "../data/commons-history";
import { provenance } from "../data/commons-provenance";
import { countyNames as commonsCounties, QueryError } from "../data/commons-query";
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
    status: { type: "string" },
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
    truncated: { type: "boolean", description: "True when records were dropped to fit the response size cap." },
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
        metadata: { type: "object", description: "The record's fields, including kind, label and dates." },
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
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: {
        institutions: countSchema({
          id: { type: "string" },
          also_known_as: { type: "array", items: { type: "string" } },
          counties: { type: "array", items: { type: "string" } },
        }),
        truncated: { type: "boolean" },
      },
      required: ["institutions"],
    },
    run: async (_args, context) => {
      const { institutions, truncated } = await facets(context);
      return { institutions, ...(truncated ? { truncated } : {}) };
    },
    invoking: "Listing institutions",
    invoked: "Listed institutions",
  },
  {
    name: "list_topics_and_counties",
    title: "List topics and counties",
    description:
      "List the topics and the nine Delaware Valley counties in The Valley Desk directory with the number of listings recorded for each. Use a returned name as the topic or county filter in search.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: { topics: countSchema({}), counties: countSchema({ state: { type: "string" } }) },
      required: ["topics", "counties"],
    },
    run: async (_args, context) => {
      const { topics, counties: places } = await facets(context);
      return { topics, counties: places };
    },
    invoking: "Listing topics and counties",
    invoked: "Listed topics and counties",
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
  properties: { ...(tools[1].outputSchema.properties as Record<string, unknown>), metadata: { type: "object", description: "Kind-specific record fields. A regional data record includes the fields below; metadata.url is its publisher URL.", properties: { ...regionalListing.properties, url: { type: "string", description: "Publisher resource URL." } } } },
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
  inputSchema: tool.inputSchema.properties.kind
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
const geoTypes = ["county", "tract", "tract-2010", "tract-group", "block-group", "block-group-2010", "zcta", "place", "planning-district", "city", "facility", "filing-organization"] as const;
function countyList(value: unknown) {
  if (value === undefined) return undefined;
  const names = String(value).split(",").map((c) => c.trim().replace(/ county$/i, "")).filter(Boolean);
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
    description: "Read a publisher's reviewed records, fields, reporting periods, source URLs and locators. Use find_record_sources to select a source. Preserve the reporting unit, status and attribution. Continue with next_after using the same filters.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["source_id"],
      properties: {
        source_id: text("Exact source ID from find_record_sources."),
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
      const before = result.records.length;
      const page = capped(result, "records");
      if (page.records.length < before) page.next_after = page.records.at(-1)!.id;
      return page;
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
        query: text("Words to match in the measure, dataset or topic, for example \"diabetes\" or \"poverty\".", limits.queryLength),
        topic: text("Exact topic name, from a previous result."),
        geo_type: { type: "string", description: "Only measures available at this geography level.", enum: geoTypes },
        dataset_id: text("Only measures from this regional dataset id, such as regional:cdc-swc5-untb."),
        page: { type: "integer", description: "Result page, 50 measures per page.", minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { total: { type: "integer" }, measures: { type: "array", items: { type: "object" } }, datasets_url: { type: "string" } }, required: ["total", "measures"] },
    run: (args, context) => guarded(async () => {
      const page = Number(args.page ?? 1);
      const found = await findMeasures(data(context), { q: args.query as string | undefined, topic: args.topic as string | undefined, geo_type: args.geo_type as string | undefined, dataset_id: args.dataset_id as string | undefined, size: 50, from: (page - 1) * 50 });
      return {
        total: found.total,
        measures: found.measures.map((m) => ({ id: m.id, label: m.label, dataset_id: m.dataset_id, dataset: m.dataset_title, unit: m.unit, topic: m.topic, geo_types: m.geo_types, period_start: m.period_start, period_end: m.period_end, source_field: m.source_field, values: m.n, url: context.origin + commonsPath + "?measure=" + encodeURIComponent(m.id) })),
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
      "Return values for one measure from The Valley Desk's regional data commons, filtered by county, geography ID, geography level, period and strata (sex, race or ethnicity, age, other). Get measure_id from find_measures. Each value has its geography, county, period, confidence limits or range where published, and a suppression flag. Cite the returned sources and show their notices.",
    inputSchema: {
      type: "object",
      properties: {
        measure_id: text("Measure id from find_measures, such as cdc-swc5-untb/sleep-ageadjprv."),
        counties: text("Comma-separated county names, for example \"Bucks, Camden\". Default: all nine."),
        geo_id: text("Exact geography ID, for example filing-organization:231352166 for CHOP."),
        geo_type: { type: "string", description: "Only this geography level.", enum: geoTypes },
        period: text("Exact period, such as 2023 or 2020-2024."),
        fiscal_end_year: text("Fiscal year-end year, such as 2024, for exact start/end date periods."),
        sex: text("Exact sex stratum."), race: text("Exact race or ethnicity stratum."), age: text("Exact age stratum."), other: text("Exact other stratum."),
        sort: { type: "string", description: "place (default) or value, highest first.", enum: ["place", "value"] },
        size: { type: "integer", description: "Values per page, 1 to 200. Default 100.", minimum: 1, maximum: 200 },
        page: { type: "integer", description: "Result page.", minimum: 1, maximum: 250 },
      },
      required: ["measure_id"],
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { total: { type: "integer" }, observations: { type: "array", items: { type: "object" } }, sources: sourceSchema, url: { type: "string" }, api: { type: "string" } }, required: ["total", "observations", "sources"] },
    run: (args, context) => guarded(async () => {
      const content: unknown[] = [{ op: "=", content: { field: "measure_id", value: args.measure_id } }];
      const counties = countyList(args.counties);
      if (counties?.length) content.push({ op: "in", content: { field: "county", value: counties } });
      const exactFields = ["geo_id", "geo_type", "period", "fiscal_end_year", "sex", "race", "age", "other"];
      for (const field of exactFields) if (args[field] !== undefined) content.push({ op: "=", content: { field, value: args[field] } });
      const size = Number(args.size ?? 100);
      const filters = { op: "and", content };
      const result = await commonsQuery(data(context), "observations", { filters, size, from: (Number(args.page ?? 1) - 1) * size, sort: args.sort === "value" ? ["value:desc"] : ["geo_name:asc"], fields: ["measure", "unit", "geo_id", "geo_type", "geo_name", "county", "period", "sex", "race", "age", "other", "value", "low", "high", "suppressed"] });
      const params = new URLSearchParams({ measure: String(args.measure_id) });
      for (const c of counties ?? []) params.append("county", c);
      for (const field of exactFields) if (args[field] !== undefined) params.set(field, String(args[field]));
      return { ...result, url: context.origin + commonsPath + "?" + params, api: context.origin + commonsApi + "/observations?filters=" + encodeURIComponent(JSON.stringify(filters)) };
    }),
    invoking: "Querying regional data",
    invoked: "Queried regional data",
  },
  {
    name: "trace_value",
    title: "Trace a value in the regional data commons",
    description:
      "Trace one regional data commons value, or a whole measure: the release it came from, the publisher's native row (with a query URL where the publisher's platform allows one), how the loader read and transformed it, its limits, earlier published versions, and which calculations it supports (difference, ratio, sum, per-capita, rank, trend), with the reason when one is not valid. Use measure_id, geo_id, period and strata exactly as query_data returns them. Do not compute a comparison this tool marks invalid.",
    inputSchema: {
      type: "object",
      properties: {
        measure_id: text("Measure id from find_measures or query_data."),
        geo_id: text("Exact geography ID of one value, such as county:42101. Needs period."),
        period: text("Exact period of the value. Leave it out for a value published without a period, as query_data then returns none."),
        sex: text("Exact sex stratum, if any."), race: text("Exact race or ethnicity stratum, if any."), age: text("Exact age stratum, if any."), other: text("Exact other stratum, if any."),
        as_of: text("Date, YYYY-MM-DD: answer with the release in force at the end of that day. same_day_releases names any releases loaded the same day.", 10),
        release: text("Release ID from releases[].id: answer with that release. Use it to read an earlier release loaded the same day."),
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
      "List sites from a regional site dataset in The Valley Desk's data commons, such as Pennsylvania hospitals, New Jersey licensed health care facilities or New Jersey pharmacies offering free naloxone. Filter by county and category. Each site has its name, category, address, county, coordinates when available and public attributes. Find dataset ids with find_measures or the datasets list. Cite the returned sources and show their notices.",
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
    outputSchema: { type: "object", properties: { total: { type: "integer" }, places: { type: "array", items: { type: "object" } }, sources: sourceSchema }, required: ["total", "places", "sources"] },
    run: (args, context) => guarded(async () => {
      const content: unknown[] = [{ op: "=", content: { field: "dataset_id", value: args.dataset_id } }];
      const counties = countyList(args.counties);
      if (counties?.length) content.push({ op: "in", content: { field: "county", value: counties } });
      if (args.category !== undefined) content.push({ op: "=", content: { field: "category", value: args.category } });
      const size = Number(args.size ?? 100);
      return { ...(await commonsQuery(data(context), "places", { filters: { op: "and", content }, size, from: (Number(args.page ?? 1) - 1) * size, sort: ["name:asc"] })), url: context.origin + commonsPath + "?places=" + encodeURIComponent(String(args.dataset_id)) };
    }),
    invoking: "Listing sites",
    invoked: "Listed sites",
  },
  {
    name: "query_history",
    title: "Read reviewed hospital history from the Data Commons",
    description: "Read reviewed changes at Delaware Valley hospital sites: closures, emergency, maternity and inpatient service changes, ownership, network and name changes. Each event separates announcements, service changes, last patients, provider terminations, property sales and contract successions as dated stages with their precision, lists original and receiving sites, competing evidence, the date evidence that each stage happened became public (knowable_from), any planned date announced in advance (planned, never evidence that it happened) and cited sources. Use as_of to see what had happened and was public on a date; summaries, notes and sources stay the full later record. Cite the event's citation and sources.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        event_id: text("Exact event ID from a previous result. Other filters are ignored.", 160),
        site: text("Roster site ID, such as pa:037201 (from the hospital coverage matrix).", 124),
        county: { type: "string", enum: Object.keys(commonsCounties), description: "Limit to one regional county FIPS code." },
        service: { type: "string", enum: Object.keys(serviceLabels), description: "Only events with a stage for this service." },
        category: { type: "string", enum: Object.keys(categoryLabels), description: "Event category." },
        stage: { type: "string", enum: Object.keys(stageLabels), description: "Only events with a stage of this kind." },
        as_of: { type: "string", pattern: dayPattern, description: "YYYY-MM-DD. Only stages that had happened or begun, with public evidence, by this date count (as_of_public); a plan or a date range alone never does. Each stage gets as_of_state." },
        date_from: { type: "string", pattern: datePattern, description: "YYYY, YYYY-MM or YYYY-MM-DD. Stages reaching this date or later." },
        date_to: { type: "string", pattern: datePattern, description: "YYYY, YYYY-MM or YYYY-MM-DD. Stages starting by this date." },
        page: { type: "integer", description: "Page number, 10 events per page.", minimum: 1, maximum: 100 },
      },
    },
    outputSchema: { type: "object", properties: { total: { type: "integer" }, events: { type: "array", items: { type: "object" } }, next_page: { type: ["integer", "null"] } }, required: ["total", "events"] },
    run: (args, context) => guarded(async () => {
      const params = new URLSearchParams({ size: "10" });
      for (const [key, value] of Object.entries(args)) if (key !== "event_id" && value !== undefined) params.set(key, String(value));
      if (args.event_id !== undefined) {
        const event = await historyEvent(data(context), String(args.event_id), context.origin, historyFilters(new URLSearchParams(args.as_of ? { as_of: String(args.as_of) } : {})).as_of);
        if (!event) throw new ToolError("No published history event has this ID.");
        return { total: 1, events: [event], next_page: null };
      }
      return capped(await historyEvents(data(context), historyFilters(params), context.origin), "events");
    }),
    invoking: "Reading hospital history",
    invoked: "Read hospital history",
  },
];
const dataDefinitions = definitions(dataTools);

function validate(schema: InputSchema, input: unknown): Args {
  if (input === undefined || input === null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) throw new ToolError("Arguments must be an object.");
  const args: Args = {};
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    const rule = schema.properties[key];
    if (!rule) throw new ToolError(`Unknown argument "${key.slice(0, 40)}". Allowed: ${Object.keys(schema.properties).join(", ") || "none"}.`);
    if (raw === undefined || raw === null || raw === "") continue;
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
      const match = rule.enum.find((option) => option.toLowerCase() === value.toLowerCase().replace(/ county$/, ""));
      if (!match) throw new ToolError(`${key} must be one of: ${rule.enum.join(", ")}.`);
      args[key] = match;
      continue;
    }
    if (rule.pattern && !(rule.pattern === dayPattern ? value.length === 10 && dateBound(value) : dateBound(value))) {
      throw new ToolError(`${key} must be a date written as ${rule.pattern === dayPattern ? "YYYY-MM-DD" : "YYYY, YYYY-MM or YYYY-MM-DD"}.`);
    }
    if (value) args[key] = value;
  }
  for (const key of schema.required ?? []) if (args[key] === undefined) throw new ToolError(`${key} is required.`);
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
function summarize(item: ApiListing, context: ToolContext, refs: Institution[]) {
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
function capped<T extends Record<string, unknown>>(result: T, list: keyof T): T {
  const entries = result[list] as unknown[];
  let truncated = false;
  while (entries.length > 1 && bytes(result) > limits.resultBytes) {
    entries.pop();
    truncated = true;
  }
  return truncated ? { ...result, truncated } : result;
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
  const names = { query: "q", sort: "sort" } as Record<string, string>;
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
    params.set(names[key] ?? key, key === "sort" ? { added: "added", date: "activity", title: "name" }[String(value)]! : String(value));
  }
  const { status, body } = await api(context, "/api/directory/listings?" + params);
  if (status !== 200) throw new Unavailable();
  const refs = await refsFor(context);
  const results = (body.listings as ApiListing[]).map((item) => summarize(item, context, refs));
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
  return capped(
    {
      results,
      page: body.page as number,
      page_size: limits.pageSize,
      total_pages: body.total_pages as number,
      total_records: body.record_total as number,
      browse_url: context.origin + browse + (view.size ? "?" + view : ""),
    },
    "results",
  );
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
    if (!context.db || !(await regionalDataEnabled(context.db))) throw new ToolError("No directory record has this id. Use search to find records and their ids.");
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
      sites: s.sites.slice(0, 20),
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
    terms: (p.terms ?? []).slice(0, 20),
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
      regionalCounts = await rows<Count>(db!,
        "SELECT f.field field,f.value value,count(*) n,CASE WHEN f.field='topic' THEN max(json_extract(v.record,'$.topic')) END name FROM research_listings l JOIN research_facets f ON f.id=l.id JOIN research_visible v ON v.id=l.id WHERE l.kind='regional-data' AND f.field IN ('institution','topic','county') GROUP BY f.field,f.value");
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
      institutions: byCount(institutions).slice(0, limits.listEntries),
      truncated: institutions.length > limits.listEntries,
      topics: byCount(topics).slice(0, limits.listEntries),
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
  return capped(
    {
      institutions: institutions.slice(0, limits.listEntries).map((entry) => present(entry)),
      truncated: institutions.length > limits.listEntries,
      topics: byCount(
        counts
          .filter((row) => row.field === "topic")
          .map((row) => ({ name: options.topic.get(row.value) ?? row.name ?? row.value, url: page("topic", row.value), listings: row.n })),
      ).slice(0, limits.listEntries),
      counties: counties.map(({ name, state }) => ({ name, state, url: page("county", facetSlug(name)), listings: count("county", facetSlug(name)) })),
    },
    "institutions",
  );
}

export async function callTool(name: string, input: unknown, context: ToolContext) {
  const tool = (tools.find((candidate) => candidate.name === name) ?? dataTools.find((candidate) => candidate.name === name))!;
  const failure = (message: string) => ({ content: [{ type: "text", text: message }], isError: true });
  try {
    // Only kind-bearing tools need a visibility lookup for input validation.
    if (dataTools.includes(tool) && !context.dataDb) throw new ToolError(`Unknown tool "${name}".`);
    const schema = tool.inputSchema.properties.kind && await regionalDataEnabled(context.db)
      ? enabledSchemas.get(name)! : tool.inputSchema;
    const structuredContent = await tool.run(validate(schema, input), context);
    return { content: [{ type: "text", text: JSON.stringify(structuredContent) }], structuredContent, isError: false };
  } catch (error) {
    if (error instanceof ToolError) return failure(error.message);
    // Fail closed: no record data leaves the server when removals or the index cannot be read.
    return failure("The directory is temporarily unavailable. No records were returned. Try again in a few minutes.");
  }
}
