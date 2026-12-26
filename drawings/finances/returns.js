// The returns of one filer: who they are for, the periods they cover, and the two sheets each one makes.
/** Months, days and years as far as they are known: "2017", "2015-05", "2025-07-01". */
export const dated = (t) => { const [y, m, d] = String(t).split("/")[0].split("-"); return new Date(Date.UTC(+y, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", ...(m && { month: "long" }), ...(d && { day: "numeric" }) }); };
const listed = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0] ?? "");
const shortly = (l) => { const first = l[0]?.split(" ")[0], same = l.length > 1 && l.every((n) => n.split(" ")[0] === first && n.split(" ").length > 1); return same ? l.map((n, i) => (i ? n.slice(first.length + 1) : n)) : l; };
/** Who filed, for what, and what stands above it. The sites, [name, short name], are those that give this EIN in their price files today. */
export function identify({ ein, who: w, sites: at }) {
  const covers = w.told ?? w.whole ?? (w.group ? `A group return for the ${w.name}` : at.length > 1 ? `Covers ${at.length} sites with this EIN today: ${listed(shortly(at.map((s) => s[1])))}` : "Covers this filer alone"), apart = w.parent && !w.parent.same ? `, not ${w.parent.name}` : "";
  return {
    ...w, ein: `${ein.slice(0, 2)}-${ein.slice(2)}`, sites: at.map((s) => s[0]), covers,
    scoped: w.told ?? (w.school ? `Covers the whole university, not only the ${w.many ? "hospitals" : "hospital"}` : at.length > 1 && !w.group ? `Covers ${at.length} sites with this EIN today` : covers) + apart, // the sites by name are in Source and in the file
    scope: covers + (w.told ? "" : apart),
  };
}

const sum = (l) => l.reduce((n, x) => n + x, 0);
/* Each part of a sheet, from the bottom up, and the lines of the form it is the sum of, in the order of the form. */
const L = (n, name, ...fields) => ({ n, name, fields });
export const VIEWS = {
  money: {
    name: "Revenue and expenses", when: "During the year", gap: { id: "result", up: "Revenue above expenses", down: "Expenses above revenue", net: "Revenue less expenses" },
    A: { name: "Revenue", of: "Part VIII", total: "revenue", parts: [
      { id: "program", name: "Program services", of: ["program"], line: "2", lines: [] },
      { id: "other-revenue", name: "Other revenue", of: ["othrev"], lines: [L("5", "Royalties", "RoyaltiesRevenue"), L("6", "Rent", "NetRentalIncomeOrLoss"), L("8", "Fundraising events", "NetIncomeFromFundraisingEvents", "NetIncmFromFundraisingEvt"), L("9", "Gaming", "NetIncomeFromGaming"), L("10", "Sales of goods", "NetIncomeOrLoss"), L("11", "All other", "OtherRevenueMisc", "MiscellaneousRevenue")] },
      { id: "investments", name: "Investments", of: ["invest"], lines: [L("3", "Interest and dividends", "InvestmentIncome"), L("4", "Bond proceeds invested", "IncomeFromInvestBondProceeds", "IncmFromInvestBondProceeds"), L("7", "Gains and losses on sales", "NetGainOrLossInvestments")] },
      { id: "contributions", name: "Contributions", of: ["contrib"], lines: [L("1a", "Federated campaigns", "FederatedCampaigns", "FederatedCampaignsAmt"), L("1b", "Membership dues", "MembershipDues", "MembershipDuesAmt"), L("1c", "Fundraising events", "FundraisingEvents", "ContriRptFundraisingEventAmt"), L("1d", "Related organizations", "RelatedOrganizations", "RelatedOrganizationsAmt"), L("1e", "Government grants", "GovernmentGrants", "GovernmentGrantsAmt"), L("1f", "All other gifts", "AllOtherContributions", "AllOtherContributionsAmt")] },
    ] },
    B: { name: "Expenses", of: "Part IX", total: "expenses", parts: [
      { id: "pay", name: "Pay and benefits", of: ["pay"], lines: [L("5", "Officers and directors", "CompCurrentOfficersDirectors", "CompCurrentOfcrDirectors"), L("6", "Other insiders", "CompDisqualPersons"), L("7", "Salaries and wages", "OtherSalariesAndWages"), L("8", "Pensions", "PensionPlanContributions"), L("9", "Other benefits", "OtherEmployeeBenefits"), L("10", "Payroll taxes", "PayrollTaxes")] },
      { id: "services", name: "Outside services", lines: [L("11a", "Management", "FeesForServicesManagement"), L("11b", "Legal", "FeesForServicesLegal"), L("11c", "Accounting", "FeesForServicesAccounting"), L("11d", "Lobbying", "FeesForServicesLobbying"), L("11e", "Fundraising", "FeesForServicesProfFundraising"), L("11f", "Investment managers", "FeesForServicesInvstMgmntFees", "FeesForSrvcInvstMgmntFees"), L("11g", "All other", "FeesForServicesOther")] },
      { id: "other-expenses", name: "Other expenses", of: ["othexp", "fund"], less: "services", lines: [L("12", "Advertising", "Advertising"), L("13", "Office", "OfficeExpenses"), L("14", "Information technology", "InformationTechnology"), L("15", "Royalties", "Royalties"), L("16", "Occupancy", "Occupancy"), L("17", "Travel", "Travel"), L("18", "Travel for officials", "TravelEntrtnmntPublicOfficials", "PymtTravelEntrtnmntPubOfcl"), L("19", "Conferences", "ConferencesMeetings"), L("20", "Interest", "Interest"), L("21", "Payments to affiliates", "PaymentsToAffiliates"), L("22", "Depreciation", "DepreciationDepletion"), L("23", "Insurance", "Insurance"), L("24", "All other", "OtherExpenses", "AllOtherExpenses")] },
      { id: "grants", name: "Grants", of: ["grants", "members"], lines: [L("1", "Organizations", "GrantsToDomesticOrgs"), L("2", "Individuals", "GrantsToDomesticIndividuals"), L("3", "Abroad", "ForeignGrants"), L("4", "Benefits to members", "BenefitsToMembers")] },
    ] },
  },
  balance: {
    name: "Assets and debts", when: "At year end", gap: { id: "net", up: "Net assets", down: "Net assets", net: "Net assets", below: "Debts above assets", signed: true },
    A: { name: "Assets", of: "Part X", total: "assets", parts: [
      { id: "buildings", name: "Buildings and equipment", lines: [L("10", "Land, buildings, equipment", "LandBuildingsEquipmentBasisNet", "LandBldgEquipBasisNet")] },
      { id: "holdings", name: "Investments", lines: [L("11", "Traded securities", "InvestmentsPubTradedSecurities", "InvestmentsPubTradedSec"), L("12", "Other securities", "InvestmentsOtherSecurities"), L("13", "Program investments", "InvestmentsProgramRelated")] },
      { id: "other-assets", name: "Other assets", lines: [L("3", "Pledges and grants due", "PledgesAndGrantsReceivable"), L("4", "Accounts receivable", "AccountsReceivable"), L("5", "Owed by officers", "ReceivablesFromOfficersEtc"), L("6", "Owed by other insiders", "ReceivablesFromDisqualPersons", "RcvblFromDisqualifiedPrsn"), L("7", "Notes and loans due", "OtherNotesLoansReceivableNet", "OthNotesLoansReceivableNet"), L("8", "Inventories", "InventoriesForSaleOrUse"), L("9", "Prepaid expenses", "PrepaidExpensesDeferredCharges", "PrepaidExpensesDefrdCharges"), L("14", "Intangible assets", "IntangibleAssets"), L("15", "All other", "OtherAssetsTotal")] },
      { id: "cash", name: "Cash", lines: [L("1", "Cash", "CashNonInterestBearing"), L("2", "Savings and short term", "SavingsAndTempCashInvestments", "SavingsAndTempCashInvst")] },
    ] },
    B: { name: "Debts", of: "Part X", total: "debts", parts: [
      { id: "bonds", name: "Bonds", lines: [L("20", "Tax-exempt bonds", "TaxExemptBondLiabilities")] },
      { id: "loans", name: "Loans", lines: [L("22", "From officers and insiders", "LoansFromOfficersDirectors"), L("23", "Secured", "MortNotesPyblSecuredInvestProp", "MortgNotesPyblScrdInvstProp"), L("24", "Unsecured", "UnsecuredNotesLoansPayable")] },
      { id: "other-debts", name: "Other debts", lines: [L("19", "Deferred revenue", "DeferredRevenue"), L("21", "Held for others", "EscrowAccountLiability"), L("25", "All other", "OtherLiabilities")] },
      { id: "bills", name: "Unpaid bills", lines: [L("17", "Accounts payable", "AccountsPayableAccruedExpenses", "AccountsPayableAccrExpnss"), L("18", "Grants payable", "GrantsPayable")] },
    ] },
  },
};
export const sideOf = (view, id) => (id === VIEWS[view].gap.id ? "gap" : ["A", "B"].find((s) => VIEWS[view][s].parts.some((p) => p.id === id)) ?? null);

const spans = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 2629.8e6);

const mon = (t) => new Date(t).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
// Show one set of amounts per period without inferring filing dates from IRS file numbers.
// A marked amendment is a display choice when the source has no replacement order.
function forPeriod(files) {
  const available = files.filter((x) => !x.replaced);
  const candidates = available.length ? available : files;
  const amendments = candidates.filter((x) => x.marked === 1);
  const picked = amendments.length === 1 ? amendments[0] : candidates.reduce((a, b) => a.id < b.id ? a : b);
  const others = files.filter((x) => x !== picked);
  const unordered = others.length > 0 && available.length !== 1;
  const differs = others.some((x) => Object.keys(picked.v).some((k) => picked.v[k] !== x.v[k]));
  const choice = unordered ? (amendments.length === 1 ? "marked amendment shown" : "lowest file number shown") : "";
  return { ...picked, others, unordered, choice, differs };
}

/** A filer’s periods, oldest first. Keep all the source returns for each period together. */
export function gather(f) {
  const h = { ein: f.ein, name: f.who.name, who: identify(f), list: [], missing: [] };
  const periods = new Map();
  for (const x of f.returns) {
    const key = `${x.s}/${x.e}`;
    if (!periods.has(key)) periods.set(key, []);
    periods.get(key).push(x);
  }
  for (const x of [...periods.values()].map(forPeriod).sort((a, b) => a.e.localeCompare(b.e) || a.s.localeCompare(b.s))) {
    const last = h.list.at(-1), r = { ...x, months: spans(x.s, x.e), year: x.e.slice(0, 4) };
    const hole = last ? spans(last.e, r.s) : 0; if (hole > 1) { const year = r.s.slice(0, 4) === last.e.slice(0, 4) ? r.s.slice(0, 4) : String(Number(last.e.slice(0, 4)) + 1), end = String(Number(year) + Math.max(1, Math.round(hole / 12)) - 1); h.missing.push({ before: r, months: hole, year, label: end === year ? year : `${year} to ${end}`, span: `${mon(Date.parse(last.e) + 864e5)} to ${mon(Date.parse(r.s) - 864e5)}` }); }
    r.key = last?.year === r.year ? r.e.slice(0, 7) : r.year; h.list.push(r);
  }
  h.first = Object.fromEntries(Object.entries(VIEWS).map(([v, V]) => [v, h.list.find((r) => r.v[V.A.total] < r.v[V.B.total]) ?? null])); // the first return with the second sheet above the first
  h.ended = h.list.at(-1).e < "2025-06-30"; // it files no more: no return for the year ended June 2025
  return divide(h);
}

/** Line 24 of Part IX: up to six amounts the filer names in its own words. Through tax year 2010 the last is 24f, after that 24e. */
function residual(r, m, words = {}) {
  const total = (k) => m[k] ?? {}, last = r.s < "2011" ? "f" : "e", out = [];
  for (let i = 1; i < 6; i++) { const x = total(`OtherExpenses[${i}]`); if (Number.isFinite(x.all)) out.push({ n: `24${"abcde"[i - 1]}`, name: words["abcde"[i - 1]] ?? "Named on the return", ...x, v: x.all }); }
  const x = total("AllOtherExpenses"); if (Number.isFinite(x.all)) out.push({ n: `24${last}`, name: "All other expenses", ...x, v: x.all });
  return out.sort((a, b) => b.v - a.v);
}
/** Part XI: how net assets went from the first day of the year to the last. */
function walked(r, t) {
  const new12 = r.s >= "2012", at = (...k) => k.map((x) => t[x]).find((v) => v !== undefined), rows = [], add = (n, name, v) => { if (v) rows.push({ n, name, v }); }, open = at("NetAssetsOrFundBalancesBOYAmt", "NetAssetsOrFundBalancesBOY");
  if (open === undefined) return [];
  add("3", "Revenue less expenses", r.v.surplus); add("5", "Unrealized gains and losses", at("NetUnrlzdGainsLossesInvstAmt", "ReconciliationUnrealizedInvest")); add("6", "Donated services", at("DonatedServicesAndUseFcltsAmt")); add("7", "Investment expenses", at("InvestmentExpenseAmt")); add("8", "Prior period adjustments", at("PriorPeriodAdjustmentsAmt")); add(new12 ? "9" : "5", "Other changes", at("OtherChangesInNetAssetsAmt", "ReconcilationOtherChanges"));
  const rest = r.v.net - open - sum(rows.map((x) => x.v)); if (Math.abs(rest) > 1) rows.push({ n: "", name: r.s < "2010" ? "Not itemized on the form" : "Not itemized here", v: rest });
  const seen = r.s >= "2010"; if (!seen) for (const x of rows) x.n = ""; // the form had no such part before tax year 2010
  return [{ n: seen ? "4" : "", name: "On the first day", v: open, end: true }, ...rows, { n: new12 ? "10" : seen ? "6" : "", name: "On the last day", v: r.v.net, end: true }];
}

/** Both pairs of sheets, from the lines of the form. */
function divide(h) {
  const extra = new Map(h.list.map((r) => [r.id, { flat: {}, by: {} }]));
  for (const r of h.list) for (const [f, v] of Object.entries(r.more)) { const x = extra.get(r.id), [k, c] = f.split("/"); if (!c) { x.flat[k] = v; continue; } const o = (x.by[k.replace("Grp", "")] ??= {}); o[/^Total/.test(c) ? "all" : /^Prog/.test(c) ? "program" : /^Man/.test(c) ? "management" : "fundraising"] = v; }
  for (const r of h.list) { const x = extra.get(r.id); r.rest = residual(r, x.by, r.words); r.walk = walked(r, x.flat); }
  const of = new Map(h.list.map((r) => [r.id, {}]));
  for (const r of h.list) for (const [f, v] of Object.entries(r.lines)) { const t = of.get(r.id), k = f.split("/")[0].replace(/\[\d+\]$/, "").replace(/Grp$/, ""); t[k] = (t[k] ?? 0) + v; }
  for (const r of h.list) {
    const t = of.get(r.id), known = /^\d+$/.test(r.id); // Scans have Part I totals and a separate transcription of 24a–e.
    for (const [view, V] of Object.entries(VIEWS)) {
      const out = r[view] = { a: r.v[V.A.total], b: r.v[V.B.total] };
      for (const s of ["A", "B"]) {
        const total = r.v[V[s].total], parts = V[s].parts.map((p) => {
          const lines = p.lines.map((l) => ({ n: l.n, name: l.name, v: sum(l.fields.map((f) => t[f] ?? 0)) })).filter((l) => l.v).sort((a, b) => b.v - a.v), v = p.of ? sum(p.of.map((k) => r.v[k] ?? 0)) : sum(lines.map((l) => l.v));
          return { id: p.id, name: p.name, side: s, v, line: p.line, less: p.less, lines };
        });
        for (const p of parts) if (p.id === "grants" && r.v.members && !r.v.grants) p.name = "Benefits to members";
        for (const p of parts) if (p.less) { const n = parts.find((x) => x.id === p.less); p.v -= n.v; if (!known) { n.unknown = p.unknown = true; p.name = "Other expenses incl. services"; } }
        for (const p of parts) for (const l of p.lines) if (V === VIEWS.money && s === "B" && l.n === "24" && Math.abs(sum(r.rest.map((x) => x.v)) - l.v) < 7) l.subs = r.rest;
        for (const p of parts) {
          // Keep a reported subtotal even when we cannot reconstruct its detail from this return.
          if (Math.abs(sum(p.lines.map((l) => l.v)) - p.v) > 6) p.lines = [];
          p.noDetail = !p.line && (!known || (!p.lines.length && p.v !== 0));
        }
        out[s] = parts; out[`whole${s}`] = !!total && ((view === "balance" && !known) || Math.abs(sum(parts.map((p) => p.v)) - total) > Math.max(6, Math.abs(total) * 1e-5)); // one return, Temple University Health System for June 2016, misses its own total by $860 // the total is known and its parts are not
      }
    }
  }
  // Part I line 20 and 21, first day. A return that opens at another amount than the last one closed with, by $1,000 or more, is told apart; across a stretch without a return there is nothing to hold it against.
  h.list.forEach((r, j) => {
    const t = extra.get(r.id).flat, p = h.list[j - 1], a = t.TotalAssetsBOYAmt ?? t.TotalAssetsBOY, b = t.TotalLiabilitiesBOYAmt ?? t.TotalLiabilitiesBOY; r.opened = { a, b }; r.reopens = null;
    if (!p || a === undefined || b === undefined || h.missing.some((m) => m.before === r)) return; const da = a - p.balance.a, db = b - p.balance.b; if (Math.max(Math.abs(da), Math.abs(db)) >= 1000) r.reopens = { from: p, a: da, b: db };
  });
  return h;
}
/** Owed per $100 owned, in cents: bonds and loans, and the rest, which is what the two leave, so that they add up as shown. Null with nothing owned; the split is null where the lines are not held. */
export function owed(r) {
  const x = r?.balance; if (!(x?.a > 0)) return null; const cents = (v) => Math.round(v / x.a * 1e4), all = cents(x.b), borrowed = x.wholeB ? null : cents(sum(x.B.filter((p) => BORROWED.includes(p.id)).map((p) => p.v)));
  return { all: all / 100, borrowed: borrowed === null ? null : borrowed / 100, rest: borrowed === null ? null : (all - borrowed) / 100 };
}
export const BORROWED = ["bonds", "loans"], dollars = (v) => `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, more = (v) => { const n = Math.round(v * 100) / 100; return n ? `${n > 0 ? "+" : ""}${dollars(n)}` : "no change"; };

const none = (v) => v === null || v === undefined, sign = (v) => (v < 0 ? "−" : "");
export const brief = (v) => amount(v, 1);
export const full = (v) => (none(v) ? "blank" : `${sign(v)}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`);
export const ended = (r) => new Date(r.e).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
/** The last day, in full. */
export const lastDay = (r) => dated(r.e);
export const span = (r) => (r.months < 11 ? `${r.months} months ended ${lastDay(r)}` : `fiscal year ended ${lastDay(r)}`);
/** What a reader must know about a return before using it. */
export const flags = (r) => [
  r.months < 11 && `${r.months} months`,
  r.others.length && `${r.others.length + 1} returns${r.differs ? " with different amounts" : ""}`,
  r.unordered && "filing order unknown",
  r.choice || (r.marked === 1 && "marked amended"),
].filter(Boolean);

/** Identify the exact file in the drawing and give each other return its own amounts and link. */
export function filingSources(r) {
  return [r, ...r.others].map((file) => {
    const which = file === r ? "Shown" : file.replaced ? "Replaced return" : "Other return";
    const mark = file.marked === 1 ? ", marked amended" : file.marked === 0 ? ", not marked amended" : "";
    const label = `${which}, IRS file ${file.id}${mark}`;
    const totals = `revenue ${full(file.v.revenue)}, expenses ${full(file.v.expenses)}, net assets ${full(file.v.net)}`;
    return { label, totals, url: file.url };
  });
}
/* Figures that agree. An amount is shown in millions, billions or dollars, and every figure of a sum takes another decimal until the sum holds as shown. Past three decimals the dollars stand in full. */
const ALL = 4, step = (v, d) => { const a = Math.abs(v); return d >= ALL || a < 999.5e3 ? 1 : a >= 999.95e6 ? 1e9 / 10 ** (d + 1) : 1e6 / 10 ** d; }, seen = (v, d) => { const u = step(v, d); return Math.sign(v) * Math.round(Math.abs(v) / u) * u; };
/** An amount with d decimals of a million. */
export const amount = (v, d = 1) => { if (none(v)) return "blank"; const a = Math.abs(v); return d >= ALL || a < 999.5e3 ? full(v) : `${sign(v)}$${a >= 999.95e6 ? `${(Math.abs(seen(v, d)) / 1e9).toFixed(d + 1)}B` : `${(Math.abs(seen(v, d)) / 1e6).toFixed(d)}M`}`; };
/** A change, always with its sign. */
export const change = (v, d = ALL) => (none(v) ? "change unknown" : v ? `${v < 0 ? "−" : "+"}${amount(Math.abs(v), d)}` : "no change");
/** The fewest decimals at which every [parts, total] adds up as it is shown. */
export const agree = (sums, most = ALL) => { for (let d = 1; d < most; d++) if (sums.every(([p, t]) => Math.abs(sum(p.map((v) => seen(v, d))) - seen(t, d)) <= Math.max(...[...p, t].map((v) => step(v, d))) * .5001)) return d; return most; };
export const share = (v, of) => { if (!of) return ""; const p = (v / of) * 100; return p > 0 && p < .05 ? "<0.1%" : `${p < 0 ? "−" : ""}${Math.abs(p).toFixed(1)}%`; };
export const period = (r) => (r.months < 11 ? `${r.months} months ended ${ended(r)}` : `Year ended ${ended(r)}`);
