import ledger from "../../graphics/corrections.json" with { type: "json" };

export function graphicCorrection(edition: string, id: string) {
  if (edition !== ledger.edition) return;
  const change = ledger.changes.find(item => item.graphic === id);
  if (!change) return;
  return {
    date: ledger.date, note: change.note,
    sources: ledger.sources.filter(source => change.sources.includes(source.id)),
  };
}

const text = { type: "string" };
const date = { ...text, format: "date" };
const uri = { ...text, format: "uri" };
export const graphicCorrectionSchema = {
  type: "object", required: ["date", "note", "sources"],
  properties: {
    date, note: text,
    sources: { type: "array", items: { oneOf: [
      {
        type: "object", required: ["id", "ccn", "name", "url", "sha256", "updated", "checked_on"],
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
    ] } },
  },
};
