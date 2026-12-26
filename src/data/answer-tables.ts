import { html } from "../ingest/public-directory-ui";

export const tableIndex = "tables.v1.json";

// Keep the existing CSV names and order in each edition's file list. The original
// release ZIP and its checksums predate these additional, separately hashed formats.
export function answerTables(labels: Record<string, string>) {
  const groups = Object.entries(labels).map(([table, label]) => ({
    label,
    formats: [
      [table + ".csv", "CSV", "text/csv"],
      [table + ".v1.json", "JSON", "application/json"],
      [table + ".v1.parquet", "Parquet", "application/vnd.apache.parquet"],
    ] as const,
  }));
  return {
    additional: [...groups.flatMap(g => g.formats.slice(1).map(([name]) => name)), tableIndex],
    formats: groups.flatMap(g => g.formats.map(([name, type, mime]) => [name, g.label + " · " + type, mime] as const)),
    downloads(base: string) {
      const path = html(base);
      return `<ul class="answer-list">${groups.map(g =>
        `<li>${html(g.label)} · ${g.formats.map(([name, type]) =>
          `<a download href="${path}${name}" aria-label="${html(g.label)} in ${type}">${type}</a>`).join(" · ")}</li>`).join("")}</ul>
        <p><a href="${path}${tableIndex}">Column types, row counts and SHA-256 checksums (JSON)</a></p>`;
    },
  };
}
