import table from "../../scripts/regional-data/institution-identity/state-list-numbers.json" with { type: "json" };
import { hospitalClosedLabel } from "./hospital-names";

// The Medicare number of each hospital on the Pennsylvania and New Jersey state lists, or why it has none.
const lists = new Set(["regional:pa-hospitals-2025", "regional:nj-acute-care-facilities"]);
const facilities = table as Record<string, { ccn?: string; reason?: string }>;

export function stateListHospital(dataset: string, id: unknown): { ccn: string | null; reason: string | null; closed: string | null } | null {
  const row = lists.has(dataset) && Object.hasOwn(facilities, String(id)) ? facilities[String(id)]! : null;
  return row && { ccn: row.ccn ?? null, reason: row.reason ?? null, closed: row.ccn ? hospitalClosedLabel(row.ccn) : null };
}
