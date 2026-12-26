import { q } from "../shared/page.js";
import * as names from "../shared/names.js";

/** Months are counted from year 0, so a period is two whole numbers. */
export const month = (t) => +t.slice(0, 4) * 12 + +t.slice(5, 7) - 1;
export const stamp = (m) => `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
const at = (m, how) => new Date(Date.UTC(Math.floor(m / 12), m % 12, 1)).toLocaleDateString("en-US", { month: how, year: "numeric", timeZone: "UTC" });
export const mon = (m) => at(m, "short"), full = (m) => at(m, "long");
export const day = (d, how = "short") => new Date(`${d}T00:00Z`).toLocaleDateString("en-US", { month: how, day: "numeric", year: "numeric", timeZone: "UTC" });
/** The returns here cover July 2009 to June 2025; a few filers go on to December 2025 and list nothing newer. Bonds paid off before July 2009 are on none of them, so nothing older is drawn. */
export const FIRST = month("2009-07"), LAST = month("2025-06");
export const PENN = "231352685", TJU = "231352651", UNI = "university", UNIS = { [`${UNI}-penn`]: "upenn", [`${UNI}-jefferson`]: "thomas-jefferson-university" }, isUni = (who) => who in UNIS;
/** One debt on two filers' returns: Lansdale lists the bonds it shares with Abington, and the Einstein network took over the bond of its Montgomery hospital. */
const SHARED = { 263359979: "231352152", 204193243: "465338502" };
/** Trinity Health, the national parent, lists whole issues that its hospitals here list by their shares. */
const TRINITY = "351443425";
const curl = (t) => t.replaceAll("'", "’"), DAY = 864e5, away = (a, b) => Math.abs(Date.parse(a.d) - Date.parse(b.d)) / DAY;
const groupBy = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; };

/** The authorities that issue the bonds, by their own names. Returns write them in capitals and shorten them many ways. */
const THROUGH = [[/^PA HIGHER ED/i, "Pennsylvania Higher Educational Facilities Authority"], [/^MONTGOMERY C(OUN)?TY HIGHER/i, "Montgomery County Higher Education and Health Authority"], [/^MONTGOMERY C(OUN)?TY INDUS/i, "Montgomery County Industrial Development Authority"], [/^CAMDEN COUNTY IMPROVEMENT/i, "Camden County Improvement Authority"], [/^NEW JERSEY ECONOMIC/i, "New Jersey Economic Development Authority"], [/^(NJ|NEW JERSEY) HEALTH CARE/i, "New Jersey Health Care Facilities Financing Authority"], [/^TELFORD/i, "Telford Industrial Development Authority"], [/^(SAINT|ST\.?) MARY HOSPITAL AUTH/i, "St. Mary Hospital Authority"], [/^HOSPITALS? AND HIGHER ED/i, "Hospitals and Higher Education Facilities Authority of Philadelphia"], [/^DOYLESTOWN HOSP/i, "Doylestown Hospital Authority"], [/^PHILADELPHIA AUTHORITY FOR INDUS/i, "Philadelphia Authority for Industrial Development"], [/^BUCKS COUNTY INDUS/i, "Bucks County Industrial Development Authority"], [/^(THE )?BERKS COUNTY M/i, "Berks County Municipal Authority"], [/^BERKS COUNTY IND/i, "Berks County Industrial Development Authority"], [/^CHESTER COUNTY H/i, "Chester County Health and Education Facilities Authority"], [/^(PENNSYLVANIA HIGHER ED|PHEFA)/i, "Pennsylvania Higher Educational Facilities Authority"], [/^PHILA ?AUTHORITY FOR IND/i, "Philadelphia Authority for Industrial Development"], [/^(THE )?(HOSP|PHILADELPHIA HIGHER)/i, "Hospitals and Higher Education Facilities Authority of Philadelphia"]];
const through = (t) => t && ((THROUGH.find(([re]) => re.test(t))?.[1] ?? t) + (/COMM PAPER/i.test(t) ? ", commercial paper" : "") + (t.match(/SERIES (?:OF )?([A-Z]{0,2} ?\d{4} ?[A-Z]?)\b/i) ? `, series ${t.match(/SERIES (?:OF )?([A-Z]{0,2} ?\d{4} ?[A-Z]?)\b/i)[1].toUpperCase()}` : ""));

/** A bond is on every yearly return while it is owed. It is kept once, as the borrower's latest return gives it. */
export async function load() {
  const [raw, returns, sources] = await Promise.all([q("listings"), q("returns"), q("source")]);
  const url = new Map(returns.map((r) => [r.obj, r.url]));
  // The edition drops superseded object IDs using the IRS return-status
  // ledger. An object number is not a filing timestamp.
  const outside = (r) => names.filerRole(r.ein) === "outside", kept = raw, alike = (a, b) => Math.abs(a.p - b.p) < 5 && away(a, b) <= 60;
  const whole = kept.filter((r) => r.ein === TRINITY), hospitals = kept.filter((r) => names.comparableFiler(r.ein) && r.ein !== PENN), rows = [];
  for (const r of kept) {
    if (outside(r) || whole.some((w) => alike(w, r))) continue;
    // a bond that a hospital listed first stays the hospital's when its parent or university takes over the listing
    const first = names.comparableFiler(r.ein) ? null : hospitals.find((x) => alike(x, r)) ?? (r.ein === TJU ? kept.find((x) => names.filerRole(x.ein) === "parent" && alike(x, r)) : null), own = first?.ein ?? r.ein;
    rows.push({ ...r, by: r.ein, ein: SHARED[own] ?? own });
  }
  const bonds = [], seen = new Map();
  for (const [ein, mine] of groupBy(rows, (r) => r.ein)) {
    const lines = [...groupBy(mine, (r) => `${r.d}|${r.p}`).values()].map((l) => ({ l, d: l[0].d, p: l[0].p, on: new Set(l.map((r) => r.pe)) })), groups = [];
    for (const a of lines) {
      const same = (b) => ![...a.on].some((x) => b.on.has(x)) && (a.d === b.d || (a.p === b.p && away(a, b) <= 365) || (away(a, b) <= 60 && Math.abs(a.p - b.p) <= .15 * Math.max(a.p, b.p)));
      const hit = groups.filter((g) => g.some(same)), g = [a, ...hit.flat()]; for (const x of hit) groups.splice(groups.indexOf(x), 1); groups.push(g);
    }
    for (const g of groups) {
      const end = g.flatMap((a) => [...a.on]).sort().at(-1), a = g.find((x) => x.on.has(end)), hospital = ein !== TJU && (ein !== PENN || g.some((x) => x.l.some((r) => /UPHS/i.test(r.issuer ?? ""))));
      const uni = ein === TJU ? `${UNI}-jefferson` : hospital ? null : `${UNI}-penn`, place = ein === PENN ? (hospital ? "penn-medicine" : "upenn") : names.known(`filer-${ein}`), on = [...new Map(g.flatMap((x) => x.l).sort((x, y) => (x.pe < y.pe ? 1 : -1)).map((r) => [r.pe, { pe: r.pe, url: url.get(r.obj), obj: r.obj }])).values()];
      for (const r of a.l.filter((x, i, l) => x.pe === end && !l.slice(0, i).some((y) => y.pe === end && y.by !== x.by))) {
        const base = `${ein}-${r.d}-${Math.round(r.p / 1e5)}`, n = (seen.get(base) ?? 0) + 1; seen.set(base, n);
        bonds.push({ id: n > 1 ? `${base}-${n}` : base, ein, by: r.by, who: uni ?? ein, uni: !!uni || ein === PENN, uphs: ein === PENN && hospital, locator: r.locator, object: r.obj,
          short: ein === PENN && hospital ? "Penn · UPHS" : names.short(place),
          name: ein === PENN && hospital ? "University of Pennsylvania (UPHS tag)" : curl(names.show(place)), filer: curl(names.show(`filer-${r.by}`)), former: names.former(place).map((x) => x.name), d: r.d, m: month(r.d), t: month(r.d) + (+r.d.slice(8, 10) - 1) / 31, p: r.p, reported: r.built,
          // money earned on the proceeds can take the spending past the amount borrowed: a strip is filled no further than its end
          built: r.built === null ? null : Math.max(0, Math.min(r.built, r.p)), unspent: r.unspent, total: r.total, issuer: r.issuer, through: through(r.issuer), ref: r.ref, end, on, before: g.filter((x) => x !== a).map((x) => ({ d: x.d, p: x.p, end: [...x.on].sort().at(-1) })) });
      }
    }
  }
  bonds.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : b.p - a.p || (a.id < b.id ? -1 : 1)));
  return { bonds: bonds.filter((b) => b.m >= FIRST && b.m <= LAST), older: bonds.filter((b) => b.m < FIRST).length, listings: raw.length, used: rows.length, filers: new Set(rows.map((r) => r.by)).size, source: sources[0], sources };
}

const total = (l) => l.reduce((s, b) => s + b.p, 0);
/** Every period of so many years that lies inside the returns, by its last month; the highest, and the highest that shares no month with it. */
export function peaks(pool, years) {
  const n = years * 12, all = []; for (let e = FIRST + n - 1; e <= LAST; e++) all.push([e, total(pool.filter((b) => b.m <= e && b.m > e - n))]);
  const top = (l) => l.reduce((a, b) => (b[1] > a[1] ? b : a), l[0]), best = top(all);
  return { best, next: top(all.filter(([e]) => Math.abs(e - best[0]) >= n)) };
}
/** What was borrowed in a period and what it was spent on. */
export function period(pool, end, years) {
  const list = pool.filter((b) => b.m <= end && b.m > end - years * 12), told = list.filter((b) => b.built !== null), built = told.reduce((s, b) => s + b.built, 0), unknown = total(list) - total(told);
  return { list, end, start: end - years * 12 + 1, total: total(list), built, unknown, other: total(told) - built };
}
