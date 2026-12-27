import scans from "../../scripts/regional-data/irs-990/scan-expenses.json" with { type: "json" };
import filed from "../../drawings/finances/filed-words.json" with { type: "json" };
import who from "../../drawings/finances/filers.json" with { type: "json" };
import type { CommonsDb } from "./commons";
import { boundariesDrawing } from "./drawing-boundaries";

/** What each drawing on a page is made from, in one small answer. The caller keeps one copy per data version. */

export const drawingsRoute = "/drawings";
export async function drawingData(db: CommonsDb, path: string): Promise<unknown> {
  const [name, id, ...extra] = path.split("/");
  if (name === "finances" && id && !extra.length) return financesDrawing(db, id);
  if (name === "boundaries" && extra.length < 2) return boundariesDrawing(db, id, extra[0]);
  return undefined;
}

const returns = "regional:irs-990-hospital-filings";
const filers = who.filers as Record<string, { name: string; filer: string }>;
const places = who.places as Record<string, string[]>;
const words = filed as Record<string, { amended?: number } & Record<string, unknown>>;
export const filerName = (ein: string) => filers[ein]?.name;

// The totals of a return, by the names the form has had for them. Older returns use the second.
const totals: Record<string, string[]> = {
  contrib: ["CYContributionsGrantsAmt", "ContributionsGrantsCurrentYear"], program: ["CYProgramServiceRevenueAmt", "ProgramServiceRevenueCY"], invest: ["CYInvestmentIncomeAmt", "InvestmentIncomeCurrentYear"], othrev: ["CYOtherRevenueAmt", "OtherRevenueCurrentYear"], revenue: ["CYTotalRevenueAmt", "TotalRevenueCurrentYear"],
  grants: ["CYGrantsAndSimilarPaidAmt", "GrantsAndSimilarAmntsCY"], members: ["CYBenefitsPaidToMembersAmt", "BenefitsPaidToMembersCY"], pay: ["CYSalariesCompEmpBnftPaidAmt", "SalariesEtcCurrentYear"], fund: ["CYTotalProfFndrsngExpnsAmt", "TotalProfFundrsngExpCY"], othexp: ["CYOtherExpensesAmt", "OtherExpensesCurrentYear"], expenses: ["CYTotalExpensesAmt", "TotalExpensesCurrentYear"],
  surplus: ["CYRevenuesLessExpensesAmt", "RevenuesLessExpensesCY"], assets: ["TotalAssetsEOYAmt", "TotalAssetsEOY"], debts: ["TotalLiabilitiesEOYAmt", "TotalLiabilitiesEOY"], net: ["NetAssetsOrFundBalancesEOYAmt", "NetAssetsOrFundBalancesEOY"],
};
const totalOf = new Map(Object.entries(totals).flatMap(([id, fields]) => fields.map((f) => [f, id] as const)));
const gifts = new Set(["AllOtherContributions", "GovernmentGrants", "RelatedOrganizations", "FundraisingEvents", "FederatedCampaigns", "MembershipDues", "ContriRptFundraisingEvent"].flatMap((f) => [f, `${f}Amt`]));
const isLine = (f: string) => gifts.has(f) || (!f.includes("PartVII") && /\/(Total|TotalAmt|EOY|EOYAmt|TotalRevenueColumn|TotalRevenueColumnAmt)$/.test(f));
const walk = new Set(["ReconcilationRevenueExpnssAmt", "ReconcilationRevenueExpenses", "NetUnrlzdGainsLossesInvstAmt", "ReconciliationUnrealizedInvest", "DonatedServicesAndUseFcltsAmt", "InvestmentExpenseAmt", "PriorPeriodAdjustmentsAmt", "OtherChangesInNetAssetsAmt", "ReconcilationOtherChanges",
  "NetAssetsOrFundBalancesBOYAmt", "NetAssetsOrFundBalancesBOY", "TotalAssetsBOYAmt", "TotalAssetsBOY", "TotalLiabilitiesBOYAmt", "TotalLiabilitiesBOY"]);
const isMore = (f: string) => walk.has(f) || /^(OtherExpenses(Grp)?\[[1-5]\]|AllOtherExpenses(Grp)?)\/(ProgramServices|ManagementAndGeneral|Fundraising|Total)(Amt)?$/.test(f);

type Return = { scan24?: { n: string; name: string; v: number }[]; id: string; s: string; e: string; url: string; replaced: number; marked: number | null; words: Record<string, unknown>; v: Record<string, number | null>; lines: Record<string, number>; more: Record<string, number> };

/** Every return one filer made, with the totals, the lines of the form and what the filer called its own lines. */
async function financesDrawing(db: CommonsDb, ein: string) {
  const card = filers[ein];
  if (!card) return undefined;
  const [reports, sites, amounts] = await Promise.all([
    db.prepare("SELECT source_record_id AS id,period_start AS s,period_end AS e,source_url AS url FROM institution_reports WHERE reporter_id=? AND source=?").bind(`reporter:irs-990:${ein}`, returns).all<{ id: string; s: string; e: string; url: string }>(),
    db.prepare("SELECT from_id AS id FROM institution_links WHERE to_id=? AND relationship='billing-organization' ORDER BY from_id").bind(`reporter:irs-990:${ein}`).all<{ id: string }>(),
    db.prepare(`SELECT o.other AS id,substr(m.source_field,8) AS f,o.value AS v,instr(o.marks,'replaced by a later return')>0 AS replaced
      FROM measures m CROSS JOIN observations o ON o.measure_id=m.id AND o.geo_id=?
      WHERE m.dataset_id=? AND m.source_field LIKE 'IRS990/%' AND m.source_field NOT LIKE 'IRS990/%PartVII%'`).bind(`filing-organization:${ein}`, returns).all<{ id: string; f: string; v: number | null; replaced: number }>(),
  ]);
  if (!reports.results.length) return undefined;
  const list = new Map<string, Return>(reports.results.map((r) => [r.id, { ...r, replaced: 0, marked: words[r.id] ? words[r.id]!.amended ?? 0 : null, words: Object.fromEntries(Object.entries(words[r.id] ?? {}).filter(([k]) => k !== "amended")), v: {}, lines: {}, more: {} }]));
  for (const { id, f: field, v, replaced } of amounts.results) {
    const r = list.get(id);
    if (!r) continue;
    const first = field.split(" | ")[0]!, total = totalOf.get(first);
    if (total) { r.v[total] = Math.max(r.v[total] ?? -Infinity, v ?? -Infinity); r.replaced = Math.max(r.replaced, replaced); }
    if (!v || field !== first) { if (field === first && v === 0 && isMore(field)) r.more[field] = 0; continue; }
    if (isLine(field)) r.lines[field] = v;
    if (isMore(field)) r.more[field] = v;
  }
  for (const r of list.values()) for (const k in r.v) if (r.v[k] === -Infinity) r.v[k] = null;
  // Page 10, Part IX, column A. Keep this partial transcription out of the totals and amendment lookup.
  for (const [id, scan] of Object.entries(scans)) {
    const r = list.get(id);
    if (r && scan.ein === ein && scan.start === r.s && scan.end === r.e && scan.url === r.url && scan.expenses === r.v.expenses) {
      r.scan24 = scan.lines;
    }
  }
  return { ein, who: card, sites: sites.results.map((s) => places[s.id.replace("facility:", "")]).filter(Boolean), returns: [...list.values()] };
}
