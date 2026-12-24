import table from "../../scripts/regional-data/institution-identity/hospital-names.json" with { type: "json" };

// One display name and one closed date per Medicare number, from the reviewed table built by
// scripts/regional-data/institution-identity/build_hospital_names.py. Pages print the display name and keep the
// name a source filed the hospital under on a second line ("Filed as ...").

type Entry = { name: string; short: string | null; cms_name: string; closed?: { on: string | null; label: string | null; basis: "closed" | "medicare_ended" } };
const hospitals = table.hospitals as Record<string, Entry>;

const ccnPattern = /^[0-9A-Z]{6,7}$/;
/** A Medicare number from a facility id ("facility:390111"), a bare number or a record subject. */
export function ccnOf(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim().replace(/^(?:facility|provider|reporter:cms-cost-report):/, "") : "";
  return ccnPattern.test(text) ? text : null;
}

const normalized = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The reviewed display name for a Medicare number, or null when the table has none. */
export function hospitalDisplayName(ccn: unknown): string | null {
  const key = ccnOf(ccn);
  return key ? hospitals[key]?.name ?? null : null;
}

/** The short name used on charts ("Cooper Hospital"), or null. */
export function hospitalShortName(ccn: unknown): string | null {
  const key = ccnOf(ccn);
  return key ? hospitals[key]?.short ?? null : null;
}

/**
 * The name to print and, only when the source spelled it differently, the name the source filed it under.
 * `filed` is the source's own name; with no reviewed name the filed name is printed as it came.
 */
export function hospitalName(ccn: unknown, filed?: string | null) {
  const name = hospitalDisplayName(ccn);
  const as = (filed ?? "").trim();
  if (!name) return { name: as, filedAs: null as string | null };
  return { name, filedAs: as && normalized(as) !== normalized(name) ? as : null };
}

/** "Closed May 2, 2025" or "Medicare number ended June 21, 2025"; null for an open hospital or an unknown number. */
export function hospitalClosedLabel(ccn: unknown): string | null {
  const key = ccnOf(ccn);
  const closed = key ? hospitals[key]?.closed : undefined;
  if (!closed) return null;
  if (!closed.label) return "Closed";
  return closed.basis === "closed" ? `Closed ${closed.label}` : `Medicare number ended ${closed.label}`;
}

export function hospitalIsClosed(ccn: unknown): boolean {
  const key = ccnOf(ccn);
  return Boolean(key && hospitals[key]?.closed);
}
