import words from "../../scripts/regional-data/waves/hospital-quality-reference/page-words.json" with { type: "json" };

// CMS's own words for its footnote numbers, and who each hospital measure counts, from the reviewed reference records.
const hospital = words.footnotes as Record<string, string>;
const rehabilitation = words.irf_footnotes as Record<string, string>;
const measures = words.measures as Record<string, number>;
/** The CMS hospital files share one footnote list. Rehabilitation hospitals have their own, with other meanings. */
const hospitalFiles = /^(?:regional:)?cms-(?:hospital|ipf|pch)-/;

/** The meaning of a CMS footnote in a source, or null when no reviewed list covers that source. */
export function footnoteText(source: string, footnote: unknown): string | null {
  const key = String(footnote ?? "").trim();
  if (hospitalFiles.test(source)) return hospital[key] ?? null;
  return source.startsWith("cms-irf-quality-") ? rehabilitation[key] ?? null : null;
}

/** Who a hospital measure counts: a few words to print beside the figure and CMS's full description. */
export function patientGroup(source: string, measure: unknown): { short: string; text: string } | null {
  const id = source.replace(/^regional:/, "").replace(/-linked$/, "");
  const group = words.groups[measures[`${id}/${String(measure ?? "").toUpperCase()}`] ?? -1];
  return group?.short ? { short: group.short, text: group.text } : null;
}

/** A record's fields with each footnote number followed by its meaning. */
export function withFootnoteWords(source: string, fields: Record<string, unknown>): Record<string, unknown> {
  const said = (value: unknown) => {
    const text = typeof value === "string" || typeof value === "number" ? footnoteText(source, value) : null;
    return text ? `${text} (CMS footnote ${value})` : value;
  };
  const walk = (value: unknown, key: string): unknown => {
    if (Array.isArray(value)) return value.map((item) => /footnotes?$/i.test(key) ? said(item) : walk(item, ""));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k)]));
    if (/footnote$/i.test(key) && typeof value === "string" && value.includes(",")) {
      const parts = value.split(",").map(said);
      return parts.every((part, i) => part !== value.split(",")[i]) ? parts : value;
    }
    return /footnote$/i.test(key) ? said(value) : value;
  };
  return walk(fields, "") as Record<string, unknown>;
}
