// Match complete source labels only. A branch is a different water.
export function select(name, params, read) {
  if (name !== "records") return;
  if (!Array.isArray(params.names)) throw new Error("Missing water names");
  const names = new Set(params.names);
  return read("records").filter((r) => names.has(r.name));
}
