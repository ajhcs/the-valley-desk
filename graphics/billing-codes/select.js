// Only public code identifiers and counts are present for licensed systems.
// Limit the prefix search before handing any rows to the picker.
export function select(name, params, read) {
  if (!["code", "named", "left"].includes(name)) return;
  const code = String(params.code ?? "").toUpperCase();
  if (!/^[A-Z0-9.-]{1,16}$/.test(code)) return [];
  if (name === "named") return read("links").filter(r => r.codes.split(",").includes(code)).map(({ id }) => ({ id }));
  if (name === "code") return read("dates").filter(r => r.codes.split(",").includes(code))
    .map(({ added, ended, system }) => ({ code, added, ended, system }));
  return read("other").filter(row => row.prefix.startsWith(code) || code.startsWith(row.prefix)).flatMap(row =>
    row.codes.split(",").filter(c => c.startsWith(code)).map(c => ({ code: c, system: row.system, n: row.n })))
    .sort((a, b) => Number(b.code === code) - Number(a.code === code) || b.n - a.n || a.code.localeCompare(b.code)).slice(0, 12);
}
