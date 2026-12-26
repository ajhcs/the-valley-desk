// Parse the VA's published numbers identically for the quarter picker and bars.
// A trailing asterisk is a note. Missing or nonnumeric cells cannot qualify.
export const num = (v) => {
  const match = /^(-?\d*\.?\d+(?:e-?\d+)?)\*?$/i.exec(String(v ?? "").trim());
  return match ? +(+match[1]).toFixed(6) : null;
};
export function select(name, params, read) {
  if (name !== "items" && name !== "releases") return;
  const rows = read("items").filter(r => r.station === params.station);
  if (!rows.length) throw Error("Unknown VA station.");
  if (name === "items") {
    const quarter = rows.filter(r => String(r.fy) === String(params.fy) && String(r.fq) === String(params.fq));
    if (!quarter.length) throw Error("Unknown VA release.");
    return quarter;
  }
  const releases = new Map();
  for (const row of rows) {
    const { fy, fq } = row, key = fy + "-" + fq;
    if (!releases.has(key)) releases.set(key, { fy, fq, listed: 0, fair: 0, reg: 0, va: 0 });
    const tally = releases.get(key);
    tally.listed++;
    if (!["score", "reg", "nat", "five", "bot", "va"].every(k => num(row[k]) !== null)) continue;
    tally.fair++;
    for (const k of ["reg", "va"]) if ((num(row.score) - num(row[k])) * (row.dir === "↑" ? 1 : -1) > 0) tally[k]++;
  }
  return [...releases.values()];
}
