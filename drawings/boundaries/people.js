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
/** The ages the page opens on. The poverty of people 18 to 24 tells where students live. The rest is asked for when a reader opens the ages. */
export const opensOn = (what, age) => age === "all" || (what === "poverty" && age === "18-24");
export const FEW = 100, WIDE = 10, SURE = 2.576 / 1.645, MOST = 24, SHORTEST = .07;
export const valid = (what, age) => { const w = MEASURES[what] ? what : "poverty"; return [w, MEASURES[w].ages[age] ? age : "all"]; };

/** Share and its 90% margin in percent, by the Census Bureau's formula. nv and dv are the squares of the margins of n and d; zero estimates bring one margin, not one each. */
function rate(n, nv, d, dv) {
  if (!d) return { p: null, moe: null, n: 0, d: 0 };
  const p = n / d, a = nv, b = p * p * dv, v = a - b <= 0 || n >= d ? a + b : a - b;
  return { n, d, p: 100 * p, moe: (100 * Math.sqrt(v)) / d };
}
/** One rate for each tract, in the order of the answer: { n, nv, d, dv }, a list each. ok is false where nobody can say: under 100 people, or a margin over 10 points. */
export const ratesOf = ({ n, nv, d, dv }) => n.map((_, i) => { const x = rate(n[i], nv[i], d[i], dv[i]); x.ok = x.p !== null && x.d >= FEW && x.moe <= WIDE; return x; });
export const NOBODY = { p: null, moe: null, n: 0, d: 0, ok: false };
/** May a boundary be compared at all? Not beside a park, airport, base or yard, not across the Delaware, not where the tracts only touch at a corner. */
export const fair = (b) => !!b && !b.apart && b.miles >= SHORTEST;
const TENTH = (v) => Math.round(Number(`${+v.toPrecision(15)}e1`)) / 10;
/**
 * One pair under one measure and age. gap is the unrounded difference, d the one between the two shares as shown, m its 90% margin.
 * test: "99" or "90" for the strictest test the gap passes, "within" when it is no larger than its margin, "none" when a side has no reliable rate.
 */
export function read(all, b) {
  const A = all[b.a], B = all[b.b], hi = (A.p ?? -1) >= (B.p ?? -1) ? b.a : b.b, lo = hi === b.a ? b.b : b.a, base = { b, id: b.key, key: b.key, hi, lo, H: all[hi], L: all[lo] };
  if (!A.ok || !B.ok) return { ...base, gap: null, d: 0, m: null, test: "none", sure: 0 };
  const gap = Math.abs(A.p - B.p), m = Math.hypot(A.moe, B.moe), test = gap > m * SURE ? "99" : gap > m ? "90" : "within";
  return { ...base, gap, d: (Math.round(TENTH(all[hi].p) * 10) - Math.round(TENTH(all[lo].p) * 10)) / 10, m, test, sure: test === "99" ? 1 : 0 };
}
const alike = (x, y) => Math.abs(x.gap - y.gap) < 1e-9; // one tract against two neighbors at 0% gives one gap twice
/** Every eligible pair of one place and one kind of boundary, largest gap first; equal gaps share a rank. Both sides have a reliable rate and the gap passes the 90% test. */
export function eligible(all, borders, county, kind) {
  return borders.filter((b) => (!county || b.ca === county || b.cb === county) && (!kind || b.kind === kind) && fair(b)).map((b) => read(all, b)).filter((x) => x.test === "99" || x.test === "90")
    .sort((x, y) => (alike(x, y) ? 0 : y.gap - x.gap) || (x.key < y.key ? -1 : 1)).map((x, i, l) => { const lead = l.findIndex((y) => alike(x, y)); return { ...x, rank: lead + 1, tied: lead < i || !!l[i + 1] && alike(x, l[i + 1]) }; });
}
