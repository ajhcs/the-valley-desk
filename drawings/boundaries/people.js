import replicate from "./replicates.json" with { type: "json" };
export const SOURCE = replicate.source, METHOD = replicate.method;
// Who is counted, how a tract's share and its margin are worked out, and which borders stand on the ring. The server uses this file too, so nothing here touches a page.

const pad = (n) => String(n).padStart(3, "0"), range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const ins = (n) => `acs-2024-health-insurance/b27010-${pad(n)}`, pov = (n) => `acs-2024-poverty/b17001-${pad(n)}`, dis = (n) => `acs-2024-disability/b18101-${pad(n)}`;

export const MEASURES = {
  poverty: {
    name: "Poverty", dataset: "regional:acs-2024-poverty", ages: { all: "All ages", "0-4": "Under 5", "5-17": "5 to 17", "18-24": "18 to 24", "25-34": "25 to 34", "35-64": "35 to 64", "65-up": "65 and up" },
    cells(age) {
      if (age === "all") return { num: [pov(2)], den: [pov(1)] };
      const [a, b] = { "0-4": [4, 4], "5-17": [5, 9], "18-24": [10, 10], "25-34": [11, 11], "35-64": [12, 14], "65-up": [15, 16] }[age], num = [...range(a, b), ...range(a + 14, b + 14)];
      return { num: num.map(pov), den: [...num, ...num.map((n) => n + 29)].map(pov) };
    },
  },
  uninsured: {
    name: "No insurance", dataset: "regional:acs-2024-health-insurance", ages: { all: "All ages", "0-18": "Under 19", "19-34": "19 to 34", "35-64": "35 to 64", "65-up": "65 and up" },
    cells(age) { const [n, d] = { all: [[17, 33, 50, 66], [1]], "0-18": [[17], [2]], "19-34": [[33], [18]], "35-64": [[50], [34]], "65-up": [[66], [51]] }[age]; return { num: n.map(ins), den: d.map(ins) }; },
  },
  disability: {
    name: "Disability", dataset: "regional:acs-2024-disability", ages: { all: "All ages", "0-4": "Under 5", "5-17": "5 to 17", "18-34": "18 to 34", "35-64": "35 to 64", "65-74": "65 to 74", "75-up": "75 and up" },
    cells(age) {
      const rows = age === "all" ? range(0, 5) : [["0-4", "5-17", "18-34", "35-64", "65-74", "75-up"].indexOf(age)], tot = rows.flatMap((i) => [3 + 3 * i, 22 + 3 * i]);
      return { num: tot.map((n) => dis(n + 1)), den: age === "all" ? [dis(1)] : tot.map(dis) };
    },
  },
};
/** The ages the page opens on. The rest is asked for when a reader opens the ages. */
export const opensOn = (what, age) => age === "all" || (what === "poverty" && age === "18-24");
export const FEW = 100, WIDE = 10, SURE = 2.576 / 1.645, MOST = 24, SHORTEST = .07;
export const valid = (what, age) => { const w = Object.hasOwn(MEASURES, what) ? what : "poverty"; return [w, Object.hasOwn(MEASURES[w].ages, age) ? age : "all"]; };

// The ACS approximation for a proportion uses the numerator margin alone at 100%.
// https://www2.census.gov/programs-surveys/acs/tech_docs/statistical_testing/2024_Instructions_for_Stat_Testing_ACS.pdf#page=4
function rate(n, nv, d, dv) {
  const valid = Number.isFinite(n) && Number.isFinite(d) && n >= 0 && d > 0 && n <= d;
  const p = valid ? n / d : null, a = nv, b = p * p * dv;
  const variance = n === d ? a : a - b <= 0 ? a + b : a - b;
  const moe = valid && [nv, dv].every((m) => Number.isFinite(m) && m >= 0) ? 100 * Math.sqrt(variance) / d : null;
  return { n, d, p: valid ? 100 * p : null, moe, ok: moe !== null && d >= FEW && moe <= WIDE };
}
export const NOBODY = rate(null, null, null, null);
/** Supply GEOIDs only for all-age poverty on Philadelphia roads. Switch methods
 * as a set, after checking both estimates and both margins in every tract. */
export function ratesOf({ n, nv, d, dv }, ids) {
  const out = n.map((v, i) => rate(v, nv[i], d[i], dv[i]));
  if (!ids) return out;
  const index = new Map(ids.map((id, i) => [id, i]));
  const rows = Object.entries(replicate.tracts);
  if (!rows.every(([id, [a, av, b, bv]]) => {
    const i = index.get(id);
    return i !== undefined && n[i] === a && nv[i] === av && d[i] === b && dv[i] === bv;
  })) return out;
  for (const [id, [, , , , moe]] of rows) {
    const r = out[index.get(id)];
    Object.assign(r, { replicated: true, moe, ok: r.d >= FEW && moe !== null && moe <= WIDE });
  }
  return out;
}
export const method = (r) => r.replicated ? "80 Census replicates" : "ACS approximation";
export function reason(r) {
  if (r.p === null) return r.d === 0 ? "Population estimate is zero" : "Estimate unavailable";
  if (r.d < FEW) return `Estimated population below ${FEW}`;
  if (r.moe === null) return "Margin unavailable";
  if (r.moe > WIDE) return `Margin over ${WIDE} points`;
  return "";
}
export const status = (x) => x.gap === null
  ? [x.H, x.L].some((r) => r.p === null || (r.moe === null && r.d >= FEW)) ? "Data unavailable" : "Too uncertain to compare"
  : x.gap === 0 ? "Equal estimates" : x.test === "within" ? "Within the 90% margin" : `Exceeds the ${x.test}% margin`;
export const gapText = (x) => x.gap === null ? status(x) : x.gap > 0 && x.d === 0 ? "<0.1" : x.d.toFixed(1);
/** May a boundary be compared at all? Not beside a park, airport, base or yard, not across the Delaware, not where the tracts only touch at a corner. */
export const fair = (b) => !!b && !b.apart && b.miles >= SHORTEST;

/**
 * One pair under one measure and age. gap is the unrounded difference, d the rounded gap, m its 90% margin.
 * test: "99" or "90" for the strictest test the gap passes, "within" when it is no larger than its margin, "none" when a side has no reliable rate.
 */
export function read(all, b) {
  const A = all[b.a], B = all[b.b], hi = (A.p ?? -1) >= (B.p ?? -1) ? b.a : b.b, lo = hi === b.a ? b.b : b.a, base = { b, id: b.key, key: b.key, hi, lo, H: all[hi], L: all[lo] };
  const m = A.replicated && B.replicated ? replicate.pairs[b.key] : Math.hypot(A.moe, B.moe);
  if (!A.ok || !B.ok || !Number.isFinite(m)) return { ...base, gap: null, d: null, m: null, test: "none", sure: 0 };
  const gap = Math.abs(A.p - B.p), test = gap > m * SURE ? "99" : gap > m ? "90" : "within";
  return { ...base, gap, d: Math.round(+gap.toPrecision(15) * 10) / 10, m, test, sure: test === "99" ? 1 : 0 };
}
const alike = (x, y) => Math.abs(x.gap - y.gap) < 1e-9; // one tract against two neighbors at 0% gives one gap twice
/** Every eligible pair of one place and one kind of boundary, largest gap first; equal gaps share a rank. Both sides have a reliable rate and the gap passes the 90% test. */
export function eligible(all, borders, county, kind) {
  return borders.filter((b) => (!county || b.ca === county || b.cb === county) && (!kind || b.kind === kind) && fair(b)).map((b) => read(all, b)).filter((x) => x.test === "99" || x.test === "90")
    .sort((x, y) => (alike(x, y) ? 0 : y.gap - x.gap) || (x.key < y.key ? -1 : 1)).map((x, i, l) => { const lead = l.findIndex((y) => alike(x, y)); return { ...x, rank: lead + 1, tied: lead < i || !!l[i + 1] && alike(x, l[i + 1]) }; });
}

/** Use only the publisher's stated precision. A load date cannot fill an absent release date. */
export function releaseDate(sources, id) {
  const value = sources.find((s) => s.id === id)?.source_updated;
  const absent = "release date unavailable";
  if (typeof value !== "string" || !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(value)) return absent;
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || !date.toISOString().startsWith(value)) return absent;
  return date.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric",
    ...(value.length >= 7 && { month: "long" }), ...(value.length === 10 && { day: "numeric" }) });
}
