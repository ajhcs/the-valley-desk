// Members by company, plan and county, added up for each shore.
import { q, COUNTIES } from "../shared/page.js";
import { short } from "../shared/names.js";
import { SHORES } from "./land.js";

export { SHORES };

/** Medicare lists the company that owns the plan. The page uses the name people see on the card. */
const NAME = {
  "CVS Health Corporation": short("aetna"), "Independence Health Group, Inc.": short("independence"), "UnitedHealth Group, Inc.": short("unitedhealthcare"), "Humana Inc.": short("humana"),
  "Health Care Service Corporation": "HealthSpring", "Thomas Jefferson University": short("jefferson-health-plans"), "Clover Health Holdings, Inc.": short("clover"), "Elevance Health, Inc.": "Elevance",
  "Horizon Mutual Holdings, Inc": short("horizon"), "Devoted Health, Inc.": short("devoted"), "Centene Corporation": short("wellcare"), "Highmark Health": short("highmark"), "UPMC Health System": short("upmc-health-plan"),
  "Trinity Health Corporation": "Trinity LIFE", "Total Community Options, Inc.": "InnovAge LIFE", "Rifkin Managed Care Holding, LLC": "Provider Partners", "Blue Cross Blue Shield of Michigan Mutual Ins. Co.": "Blue Cross Blue Shield of Michigan",
  "Risant Health, Inc.": short("geisinger-health-plan"), "Capital Healthcare, INC.": "Capital Health LIFE", "Longevity Health Founders, LLC": "Longevity", "CAPITAL BLUE CROSS": short("capital-blue-cross"), "Inspira Health Network, Inc.": "Inspira LIFE", "Perennial Consortium, LLC": "Perennial",
};
export const county = (f) => COUNTIES[f];

/** What a place is called: a whole shore says which counties it is, so nobody cites it as a state. */
export const placeName = (p) => SHORES.find((x) => x.code === p)?.name ?? county(p);
const at = (place) => SHORES.find((x) => x.code === place)?.counties ?? [place], sum = (o, fs) => fs.reduce((t, f) => t + (o[f] ?? 0), 0);

export async function load() {
  const [a, b, c, u] = await Promise.all([q("companies"), q("counties"), q("withheld"), q("unseen")]);
  const members = Object.fromEntries(b.map((r) => [r.fips, r.members])), official = Object.fromEntries(b.map((r) => [r.fips, r.official])), cells = Object.fromEntries(b.map((r) => [r.fips, r.withheld]));
  const hid = {}; for (const r of c) (hid[r.parent] ??= {})[r.county] = r.n;
  const companies = a.map((r) => { const name = NAME[r.parent] ?? r.parent, by = JSON.parse(r.by_county); return { id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name, parent: r.parent, contracts: JSON.parse(r.contracts), by, all: Object.values(by).reduce((x, y) => x + y, 0) }; })
    .sort((x, y) => y.all - x.all || x.name.localeCompare(y.name));
  /** One company in one place: its share, or why there is none. hid: plan counts of 10 or fewer that Medicare withholds there. */
  const share = (co, place) => { const fs = at(place), n = sum(co.by, fs), h = sum(hid[co.parent] ?? {}, fs); return { n, hid: h, share: 100 * n / sum(members, fs), state: n ? "known" : h ? "withheld" : "none" }; };
  /** A company's plans with a line in either place, the largest first. */
  const kept = new Map(), plans = (co) => { if (!kept.has(co.id)) kept.set(co.id, q("plans").then((rows) => rows.filter((r) => r.parent === co.parent).map((r) => ({ ...r, by: JSON.parse(r.by_county), hid: JSON.parse(r.withheld) }))).catch((e) => { kept.delete(co.id); throw e; })); return kept.get(co.id); };
  const planIn = (p, place) => { const fs = at(place), n = sum(p.by, fs); return { n, state: n ? "known" : fs.some((f) => p.hid.includes(f)) ? "withheld" : "none" }; };
  return { companies, unseen: u[0].n, members, total: (p) => sum(members, at(p)), official: (p) => sum(official, at(p)), cells: (p) => sum(cells, at(p)), share, plans, planIn };
}
