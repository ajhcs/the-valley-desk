// Match the same return IDs as the chart, even across amended filings.
export function select(name, params, read) {
  if (name !== "uses") return;
  const filers = new Set(params.filers);
  const ids = new Set(read("filings").filter(row => filers.has(row.ein) &&
    row.e.startsWith(String(params.year) + "-")).map(row => row.id));
  return read("uses").filter(row => ids.has(row.id));
}
