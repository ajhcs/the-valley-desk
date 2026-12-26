export const regionalDataKind = "regional-data";
export const regionalDataApi = "/api/directory/regional-data";
export const regionalDataPath = (id: string) => "/discover/regional-data/" + encodeURIComponent(id);
export const regionalDataId = /^regional:[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** An embedded ID must match the row that passed the live withdrawal checks. */
export function regionalListing(id: string, serialized: string): RegionalData {
  const record = JSON.parse(serialized) as RegionalData;
  if (!id || record.id !== id) throw Error("Regional listing ID mismatch");
  return record;
}

export type DirectoryAccess = "open" | "registration" | "controlled";

export type RegionalData = {
  id: string;
  title: string;
  summary: string;
  publisher: string;
  portal: string;
  url: string;
  topic: string;
  counties: string[];
  granularity: string | null;
  time_span: string | null;
  update_cadence: string | null;
  access: DirectoryAccess;
  license: string | null;
  formats: string[] | null;
  api: { url: string; type: string } | null;
  how_to_use: { step: string; url: string; caveats: string[]; citation: string };
  added: string;
  checked: string;
  /** The publisher's own last update, copied from the freshness checks (migration 0055). */
  publisher_updated?: string | null;
  /** When the publisher first published the dataset, copied from its profile (migration 0056). */
  publisher_created?: string | null;
};

/** One column or variable, as the publisher describes it. */
export type RegionalField = { name: string; label?: string; type: string; description?: string };

/**
 * What a dataset contains, read from the publisher's own metadata by the nightly profile step
 * (`ops/regional_data_profiles.py`). Lists carry the summary; detail adds fields and queries.
 */
export type RegionalProfile = {
  checked: string | null;
  platform: string | null;
  period: { start: string; end: string } | null;
  row_count: number | null;
  regional_row_count: number | null;
  field_count: number;
  fields?: RegionalField[];
  /** Five in-region rows, checked to return data when profiled. */
  sample?: string | null;
  /** The full in-region query or download, one per state where the source needs it. */
  queries?: string[];
  note?: string | null;
  csv_skip?: number;
};
