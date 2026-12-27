import ledger from "../../graphics/corrections.json" with { type: "json" };

export function graphicCorrection(edition: string, id: string) {
  if (edition !== ledger.edition) return;
  // Newest first, with the last appended notice first on the same day.
  const [latest, ...previous] = ledger.changes.filter(item => item.graphic === id)
    .reverse().map(change => ({
      date: change.date ?? ledger.date, note: change.note,
      sources: ledger.sources.filter(source => change.sources.includes(source.id)),
    })).sort((a, b) => b.date.localeCompare(a.date));
  if (!latest) return;
  return { ...latest, ...(previous.length > 0 && { previous }) };
}

const text = { type: "string" };
const date = { ...text, format: "date" };
const uri = { ...text, format: "uri" };
const noticeSchema = {
  type: "object", required: ["date", "note", "sources"],
  properties: {
    date, note: text,
    sources: { type: "array", items: { oneOf: [
      {
        type: "object", required: ["id", "ccn", "name", "url", "sha256", "updated", "checked_on"], additionalProperties: false,
        properties: {
          id: text, ccn: text, name: text, filed_as: text, url: uri, index: uri, field: text,
          sha256: { ...text, description: "SHA-256 of the source file when checked." }, updated: date, checked_on: date,
        },
      },
      {
        type: "object", required: ["id", "name", "url", "pages"], additionalProperties: false,
        properties: {
          id: text, name: text, url: uri, pages: { type: "array", minItems: 1, items: { type: "integer", minimum: 1 } },
        },
      },
      {
        type: "object", required: ["kind", "id", "name", "url"], additionalProperties: false,
        properties: { kind: { type: "string", enum: ["reference"] }, id: text, name: text, url: uri },
      },
      {
        type: "object", required: ["kind", "id", "name", "url", "sha256"], additionalProperties: false,
        properties: {
          kind: { type: "string", enum: ["dataset"] }, id: text, name: text, url: uri, locator: text,
          sha256: { ...text, pattern: "^[a-f0-9]{64}$", description: "SHA-256 of the release used for this edition." },
        },
      },
    ] } },
  },
};

export const graphicCorrectionSchema = {
  ...noticeSchema,
  properties: {
    ...noticeSchema.properties,
    previous: { type: "array", minItems: 1, items: noticeSchema, description: "Earlier corrections, newest first." },
  },
};
