/** JSON Schema 2020-12 fragments for the read-only Data Commons routes. */
export const text = { type: "string" };
export const number = { type: "number" };
export const integer = { type: "integer" };
export const flag = { type: "boolean" };
export const ref = (name: string) => ({ $ref: "#/components/schemas/" + name });
export const nullable = (schema: object) => ({ anyOf: [schema, { type: "null" }] });
export const array = (items: object) => ({ type: "array", items });
export const record = (properties: Record<string, object | boolean>, required = Object.keys(properties)) =>
  ({ type: "object", properties, ...(required.length ? { required } : {}) });
export const query = (name: string, description: string, schema: object = text) => ({ name, in: "query", description, schema });
export const segment = (name: string, description: string, example?: string) =>
  ({ name, in: "path", description, required: true, schema: text, ...(example ? { example } : {}) });
export const json = (schema: object) => ({ "application/json": { schema } });
export const csv = { "text/csv": { schema: text } };

export const exportHeaders = {
  "Content-Disposition": { description: "CSV attachment filename.", schema: text },
  "X-Data-Notice": { description: "CSV source notices or citations, limited to 2,000 characters.", schema: text },
  Link: { description: "CSV describedby link to all columns when the detail URL fits in 8,192 characters.", schema: text },
};
const link = { ...text, format: "uri-reference" };
export const sourceFields = {
  id: text, title: text, publisher: text, source_url: text, license: nullable(text), citation: text, notice: text,
  loaded: text, source_updated: nullable(text), page: link, provenance: link,
  release: record({ id: text, edition: nullable(text), loaded: text, recorded_by: text }),
  reporting_unit: ref("CommonsReportingUnit"),
};
export const requiredSourceFields = ["id", "title", "publisher", "source_url", "license", "citation", "notice", "loaded", "source_updated", "page", "provenance"];
export const success = (description: string, schema: object) => ({ description, content: json(schema) });
export const failure = (description: string) => success(description, ref("Error"));
export const retryHeaders = { "Retry-After": {
  description: "When present, wait at least this many seconds before retrying the same request.",
  schema: { type: "integer", minimum: 1 },
} };
export const unavailable = { ...failure("The Data Commons is temporarily unavailable."), headers: retryHeaders };
export const rateLimit = { ...failure("Too many requests. Wait a minute before trying again."), headers: retryHeaders };
