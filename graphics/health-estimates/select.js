// The edition contains one complete ACS ratio per topic and tract, plus the
// two comparable modeled measures. Keep scope explicit, including empty sets.
export function select(name, params, read) {
  if (name !== "tracts" && name !== "modeled") return;
  const { c, id } = params;
  if (!Array.isArray(c) || !c.every((fips) => /^\d{5}$/.test(fips)) || !id) throw new Error("A county list and measure are required");
  const counties = new Set(c);
  return read(name).filter((r) => counties.has(r.id.slice(0, 5)) && (name === "tracts" ? r.topic : r.m) === id);
}
