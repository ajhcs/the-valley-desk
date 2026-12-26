// Filter only the dated, curated rows. Never interpret URL values as query text.
export function select(name, params, read) {
  if (name === "values") {
    if (!Array.isArray(params.codes)) throw new Error("Select a list of county measures.");
    const codes = new Set(params.codes);
    return read(name).filter(row => codes.has(row.m));
  }
  if (name === "earlier") {
    if (typeof params.code !== "string") throw new Error("Select a county measure.");
    return read(name).filter(row => row.code === params.code);
  }
}
