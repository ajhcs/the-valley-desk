import { counties } from "./public-directory-data";
import { regionalDataPath, type RegionalData, type RegionalProfile } from "./regional-data-contract";

/** Append only after the public regional-data availability gate has passed. */
export function regionalDataLlms(origin: string, records: readonly Pick<RegionalData, "id" | "title">[] = []): string {
  const links = records.map(({ id, title }) => {
    const label = title.replace(/\s+/g, " ").replace(/[\\[\]]/g, "\\$&");
    return `- [${label}](${origin + regionalDataPath(id)})`;
  });
  const entry = `\n- [Regional data](${origin}/discover/datasets?kind=regional-data): public data resources with geographic coverage, access, formats and usage guidance. Search and new listings accept kind=regional-data. JSON: ${origin}/api/directory/regional-data and ${origin}/api/directory/regional-data/{percent-encoded ID}. Resource pages: /discover/regional-data/{percent-encoded ID}.\n- [Data Commons, unified entry](${origin}/api/data/v1/search?q=keytruda): search everything by name (${origin}/api/data/v1/search?q=), resolve any identifier (${origin}/api/data/v1/resolve?id=390174), and read one card per hospital (${origin}/api/data/v1/hospitals/390174: identity, price files, drug ratios, 340B, quality and links to every related route), county (${origin}/api/data/v1/counties/philadelphia) and 340B covered entity; 340B overview, DSH and events at ${origin}/api/data/v1/340b. Lists page with after/next_after, accept format=csv, and take a county by name or FIPS.\n- [Regional data commons](${origin}/discover/data): the values inside the regional datasets in one format, for counties, tracts, ZIP codes and sites. JSON and CSV at ${origin}/api/data/v1 with GDC-style filters; start with ${origin}/api/data/v1/_mapping and ${origin}/api/data/v1/measures?q=diabetes. MCP tools: find_measures, query_data, query_places. Find hospital reporting and other reviewed source records with find_record_sources and query_records. Hospital coverage by county and site: ${origin}/api/data/v1/hospital-coverage (JSON or CSV). Published charges by file and billing code: ${origin}/api/data/v1/hospital-prices (JSON). Reviewed hospital history, with dated stages, original and receiving sites, sources and as-of dates: ${origin}/api/data/v1/history (JSON or CSV) and the MCP tool query_history. Billing codes in the hospital price files with their public meaning and validity, hospital drug prices as ratios to Medicare's Part B payment limit, and the public context around them: ${origin}/api/data/v1/codes, ${origin}/api/data/v1/drug-prices and ${origin}/api/data/v1/code-context (JSON; start at ${origin}/api/data/v1/code-meanings) and the MCP tools lookup_codes, query_drug_prices and query_code_context.\n`;
  return links.length ? entry + "\n## Regional datasets\n\n" + links.join("\n") + "\n" : entry;
}

/** Structured data mirrors the public record, including its source and use guidance. */
export function regionalDataSchema(d: RegionalData & { metadata_reviewed?: string; papers?: { id: string; title: string }[]; profile?: RegionalProfile }, origin: string) {
  const extra = (name: string, value: unknown) => ({ "@type": "PropertyValue", name, value });
  return {
    "@type": "Dataset", "@id": origin + regionalDataPath(d.id) + "#dataset",
    identifier: d.id, name: d.title, description: d.summary,
    url: origin + regionalDataPath(d.id), sameAs: d.url,
    publisher: { "@type": "Organization", name: d.publisher },
    includedInDataCatalog: { "@type": "DataCatalog", name: d.portal },
    keywords: [d.topic], spatialCoverage: d.counties.map((name) => ({ "@type": "Place", name, ...(counties.find((county) => county.name === name)?.state ? { address: { "@type": "PostalAddress", addressRegion: counties.find((county) => county.name === name)!.state, addressCountry: "US" } } : {}) })),
    ...(d.profile?.period ? { temporalCoverage: `${d.profile.period.start}/${d.profile.period.end}` } : d.time_span ? { temporalCoverage: d.time_span } : {}),
    ...(d.publisher_created ? { dateCreated: d.publisher_created } : {}),
    ...(d.publisher_updated ? { dateModified: d.publisher_updated } : {}),
    ...(d.profile?.fields?.length ? { variableMeasured: d.profile.fields.slice(0, 50).map((f) => ({ "@type": "PropertyValue", name: f.name, ...(f.label || f.description ? { description: [f.label, f.description].filter(Boolean).join(". ") } : {}) })) } : {}),
    ...(d.license ? { license: d.license } : {}),
    ...(d.access === "open" ? { isAccessibleForFree: true } : { conditionsOfAccess: d.access }),
    ...(d.api ? { distribution: [{ "@type": "DataDownload", contentUrl: d.api.url, name: d.api.type }] } : {}),
    ...(d.papers?.length ? { citation: d.papers.map((p) => origin + "/discover/publication/" + encodeURIComponent(p.id)) } : {}),
    additionalProperty: [extra("formats", d.formats), extra("granularity", d.granularity), extra("update cadence", d.update_cadence), extra("source availability checked", d.checked), extra("metadata reviewed", d.metadata_reviewed ?? d.checked), extra("how to use", d.how_to_use.step), extra("guidance URL", d.how_to_use.url), extra("caveats", d.how_to_use.caveats), extra("citation guidance", d.how_to_use.citation)].filter((p) => p.value !== null),
  };
}
