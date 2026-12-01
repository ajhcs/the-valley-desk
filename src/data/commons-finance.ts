// Hospital finances in the data commons: a hub that starts from the reporting entity, and a
// profile per IRS filing organization. IRS amounts cover the whole filing organization; CMS
// amounts cover one hospital facility. The two are never joined or shown as one kind of figure.
import { html } from "../ingest/public-directory-ui";
import irsFilings from "../../scripts/regional-data/irs-990/filings.json" with { type: "json" };
import unverifiedPaper from "../../scripts/regional-data/irs-990/unverified-paper-periods.json" with { type: "json" };
import { changeFrom, compact, coverageGrid, rankedBars, sparkline, statTiles, trendChart, yearStrip, type GridCell, type Series } from "./commons-charts";
import { countyLabel } from "./commons-query";

type Db = { prepare(sql: string): unknown };
type All = <T>(db: never, sql: string, ...args: unknown[]) => Promise<T[]>;
type View = { status: number; title: string; content: string };
type Filing = (typeof irsFilings)[number];
type Value = { measure_id: string; geo_id: string; period: string; other: string; value: number | null };

const dataset = "irs-990-hospital-filings";
const cmsDataset = "cms-hospital-cost-report-2024";
const measure = (slug: string) => `${dataset}/${slug}`;
const benefitLines: [string, string][] = [
  ["financial-assistance", "Financial assistance at cost"],
  ["unreimbursed-medicaid", "Unreimbursed Medicaid"],
  ["health-professions-education", "Health professions education"],
  ["subsidized-health-services", "Subsidized health services"],
  ["research", "Research"],
  ["community-health-improvement", "Community health improvement"],
  ["cash-and-in-kind-contributions", "Cash and in-kind contributions"],
];
const headline = ["total-revenue", "total-expenses", "total-assets", "total-liabilities", "total-community-benefits"];

const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Jun 2024" for a fiscal period ending 2024-06-30. */
const ended = (date: string) => `${month[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
const money = (v: number | null | undefined) => typeof v === "number" ? "$" + Math.round(v).toLocaleString("en-US").replace("-", "−") : "";
const percent = (part: number | null | undefined, whole: number | null | undefined) =>
  typeof part === "number" && typeof whole === "number" && whole !== 0 ? `${(Math.round((part / whole) * 1000) / 10).toFixed(1)}%` : "";

/** One return per fiscal period end: the amended return where there is one, otherwise the latest filed. */
function periods(filings: Filing[]) {
  const byEnd = new Map<string, Filing>();
  for (const filing of [...filings].sort((a, b) => a.return_id < b.return_id ? -1 : 1)) {
    const held = byEnd.get(filing.period_end);
    if (!held || filing.amended_return_marked || !held.amended_return_marked) byEnd.set(filing.period_end, filing);
  }
  return [...byEnd.values()].sort((a, b) => a.period_end < b.period_end ? -1 : 1);
}

const filers = [...new Map(irsFilings.map((f) => [f.ein, f.name])).entries()].map(([ein, name]) => {
  const returns = irsFilings.filter((f) => f.ein === ein);
  const latest = periods(returns).at(-1)!;
  return { ein, name: latest.name || name, returns, latest };
}).sort((a, b) => a.name.localeCompare(b.name));

const sourceForm = (filing: Filing) => filing.source_format === "pdf" ? "Verified scan" : "Electronic return";
const filingRecord = (commonsApi: string, filing: Filing) => `${commonsApi}/irs-990/filings?${filing.source_format === "pdf" ? "return_id" : "object_id"}=${encodeURIComponent(filing.return_id)}`;

const entityNote = `<div class="finance-entities">
  <section><h3>IRS Form 990 and Schedule H</h3><p><strong>The filing organization.</strong> One return per fiscal year from a tax-exempt organization, which can run several hospitals, clinics and other activities. Amounts cover the whole organization and are placed by its mailing county.</p></section>
  <section><h3>CMS hospital cost report</h3><p><strong>The hospital facility.</strong> One report per Medicare-certified hospital, under its own CMS Certification Number and reporting period. Amounts cover that facility and are placed by its county.</p></section>
</div>
<p class="muted">The two sources use different entities, periods and definitions. They are shown side by side and never added together.</p>`;

const allYears = [...new Set(irsFilings.map((f) => f.period_end.slice(0, 4)))].sort();
type Filer = { ein: string; name: string; returns: Filing[]; latest: Filing };

/** A filer's fiscal years by the form of the return behind each. */
function yearCells(filer: Filer, href?: string) {
  const out: Record<string, GridCell> = {};
  for (const filing of periods(filer.returns)) {
    const year = filing.period_end.slice(0, 4);
    out[year] = { state: filing.source_format === "pdf" ? "scan" : "efile", amended: filer.returns.some((f) => f.period_end === filing.period_end && f.amended_return_marked), href, tip: `${filer.name}\nFiscal year ended ${ended(filing.period_end)} · ${sourceForm(filing)}${filing.amended_return_marked ? " · amended" : ""}` };
  }
  for (const period of (unverifiedPaper as { ein: string; unverified_tax_periods: string[] }[]).find((p) => p.ein === filer.ein)?.unverified_tax_periods ?? []) {
    const year = period.slice(0, 4);
    if (allYears.includes(year) && !out[year]) out[year] = { state: "unverified", tip: `${filer.name}\nTax period ${period.slice(0, 4)}-${period.slice(4)} · a paper return is indexed but its values are not verified, so none are shown` };
  }
  return out;
}

function valuesByReturn(rows: Value[]) {
  const table = new Map<string, Record<string, number | null>>();
  for (const row of rows) {
    const slug = row.measure_id.slice(dataset.length + 1);
    (table.get(row.other) ?? table.set(row.other, {}).get(row.other)!)[slug] = row.value;
  }
  return table;
}

async function hub(db: Db, all: All, paths: { commons: string; api: string }, reviewedCounties: { fips: string; name: string }[]): Promise<View> {
  const marks = (list: string[]) => list.map(() => "?").join(",");
  const wanted = ["total-revenue", "total-expenses", "total-community-benefits"].map(measure);
  const [rows, cms] = await Promise.all([
    all<Value>(db as never, `SELECT measure_id,geo_id,period,other,value FROM observations WHERE measure_id IN (${marks(wanted)})`, ...wanted),
    all<{ name: string; county_fips: string; period: string; other: string; value: number | null }>(db as never,
      "SELECT g.name,o.county_fips,o.period,o.other,o.value FROM observations o JOIN geographies g ON g.id=o.geo_id WHERE o.measure_id=? ORDER BY o.value DESC", `${cmsDataset}/net-patient-revenue`),
  ]);
  const values = valuesByReturn(rows);
  const years = allYears;
  const lines = filers.map((filer) => {
    const series = periods(filer.returns);
    const latest = values.get(filer.latest.return_id) ?? {};
    const revenue = latest["total-revenue"], expenses = latest["total-expenses"], benefits = latest["total-community-benefits"];
    const path = years.map((year) => { const filing = series.find((f) => f.period_end.startsWith(year)); return filing ? values.get(filing.return_id)?.["total-revenue"] ?? null : null; });
    return { filer, series, revenue, expenses, benefits, path };
  });
  const loaded = lines.filter((line) => typeof line.revenue === "number");
  const href = (ein: string) => `${paths.commons}?view=finances&filer=${ein}`;
  const table = `<div class="table-scroll"><table class="data-table finance-table">
    <thead><tr><th scope="col">Filing organization</th><th scope="col">Mailing county</th><th scope="col">Fiscal year ended</th><th scope="col" class="num">Total revenue</th><th scope="col">Revenue, ${years[0]}–${years.at(-1)}</th><th scope="col" class="num">Margin</th><th scope="col" class="num">Community benefit, share of expenses</th></tr></thead>
    <tbody>${lines.map(({ filer, revenue, expenses, benefits, path }) => `<tr><th scope="row"><a href="${href(filer.ein)}">${html(filer.name)}</a><span class="muted"> EIN ${filer.ein}</span></th><td>${filer.latest.county_fips ? html(countyLabel(filer.latest.county_fips)) : ""}</td><td class="nowrap">${ended(filer.latest.period_end)}</td><td class="num">${money(revenue)}</td><td>${sparkline(path, `${filer.name} total revenue by fiscal year`)}</td><td class="num">${typeof revenue === "number" && typeof expenses === "number" ? percent(revenue - expenses, revenue) : ""}</td><td class="num">${percent(benefits, expenses)}</td></tr>`).join("")}</tbody></table></div>`;
  const cells = (filer: Filer) => yearCells(filer, href(filer.ein) + "#filings");
  const grid = coverageGrid(filers.map((filer) => ({ name: filer.name, href: href(filer.ein), cells: cells(filer) })), years, {
    name: "Fiscal years with a return, by filing organization",
    caption: "Each square is a fiscal year ending in that calendar year. An empty column means no return is indexed for that year. Values come only from electronic returns and verified scans.",
  });
  const cmsBars = rankedBars(cms.filter((r) => typeof r.value === "number").slice(0, 20).map((r) => ({ label: r.name, value: r.value as number, note: `${countyLabel(r.county_fips)} County · report period ${r.period.replace("/", " to ")} · CMS report record ${r.other}` })), {
    unit: "USD", name: "Net patient revenue by hospital facility, CMS cost reports",
    caption: `The 20 largest of ${cms.length} hospital facilities by net patient revenue. Each bar is one facility's own cost report and reporting period.`,
  });
  const total = loaded.reduce((sum, line) => sum + (line.revenue as number), 0);
  return {
    status: 200, title: "Hospital finances",
    content: `<p class="record-kind"><a href="${paths.commons}">Data commons</a></p>
      <h1>Hospital finances</h1>
      <p class="lede">What the region's nonprofit hospital organizations report to the IRS, and what each hospital facility reports to Medicare. Start from the reporting entity: the two sources describe different things.</p>
      ${entityNote}
      ${statTiles([
        { label: "Filing organizations", value: String(filers.length), note: "IRS Form 990 filers reviewed for the region" },
        { label: "Returns", value: irsFilings.length.toLocaleString("en-US"), note: `Fiscal years ending ${years[0]}–${years.at(-1)}` },
        { label: "Latest-year revenue, all filers", value: compact(total, "USD"), note: "Sum of each filer's latest return; fiscal years differ" },
        { label: "Hospital facilities", value: String(cms.length), note: "CMS cost reports, 2024 file" },
      ])}
      <section class="record-section" id="filers"><h2>Start from a filing organization</h2>
        <p class="muted">IRS Form 990. Every amount is the organization's own total for its fiscal year. Margin is revenue less expenses as a share of revenue.</p>
        ${table}
      </section>
      <section class="record-section" id="coverage"><h2>Which fiscal years are available</h2>${grid}
        <details class="use-snippet"><summary>The same coverage as a list</summary><ul class="plain-list">${filers.map((filer) => `<li><a href="${href(filer.ein)}">${html(filer.name)}</a>: ${periods(filer.returns).map((f) => f.period_end.slice(0, 4)).join(", ")}</li>`).join("")}</ul></details>
      </section>
      <section class="record-section" id="facility-county"><h2>Start from a facility county</h2>
        <p>A hospital's county and its filer's mailing county can differ. Facility links are reviewed county by county from Schedule H Part V${reviewedCounties.length ? `; so far: ${reviewedCounties.map((c) => `<a href="${paths.commons}?measure=${encodeURIComponent(measure("total-revenue"))}&facility_county=${c.fips}">${html(c.name)}</a>`).join(", ")}` : ""}. For other counties, start from the filing organization or the hospital facility.</p>
      </section>
      <section class="record-section" id="facilities"><h2>Start from a hospital facility</h2>
        <p class="muted">CMS Hospital Provider Cost Report, 2024 file. Facility values, each for that hospital's own reporting period.</p>
        ${cmsBars}
        <p>All facilities and periods: ${[["net-patient-revenue", "net patient revenue"], ["less-total-operating-expense", "total operating expense"], ["net-income-from-service-to-patients", "net income from service to patients"], ["cost-of-charity-care", "cost of charity care"], ["cost-of-uncompensated-care", "cost of uncompensated care"], ["total-assets", "total assets"]].map(([slug, label]) => `<a href="${paths.commons}?measure=${encodeURIComponent(`${cmsDataset}/${slug}`)}&sort=value">${label}</a>`).join(" · ")}.</p>
      </section>
      <p class="data-source">Sources: Internal Revenue Service, Tax Exempt Organization Search; Centers for Medicare &amp; Medicaid Services, Hospital Provider Cost Report. Values are reformatted, not changed. <a href="${paths.commons}?view=measures&dataset=regional%3A${dataset}">Every IRS field</a>.</p>`,
  };
}

async function profile(db: Db, all: All, ein: string, paths: { commons: string; api: string }): Promise<View> {
  const filer = filers.find((f) => f.ein === ein);
  if (!filer) return { status: 404, title: "Filing organization not found", content: `<p>That EIN is not among the reviewed filing organizations. <a href="${paths.commons}?view=finances">See the hospital finances</a>.</p>` };
  const wanted = [...headline, ...benefitLines.map(([slug]) => slug)].map(measure);
  const rows = await all<Value>(db as never,
    `SELECT measure_id,geo_id,period,other,value FROM observations WHERE geo_id=? AND measure_id IN (${wanted.map(() => "?").join(",")})`, `filing-organization:${ein}`, ...wanted);
  const values = valuesByReturn(rows);
  const series = periods(filer.returns);
  const at = (filing: Filing, slug: string) => values.get(filing.return_id)?.[slug] ?? null;
  const line = (name: string, slug: string): Series => ({ name, points: series.map((f) => ({ key: f.period_end, label: f.period_end.slice(0, 4), value: at(f, slug) })) });
  const latest = filer.latest;
  const revenue = at(latest, "total-revenue"), expenses = at(latest, "total-expenses"), benefits = at(latest, "total-community-benefits");
  const prior = series.at(-2);
  const since = prior ? ended(prior.period_end) : "";
  const span = `${allYears[0]} to ${allYears.at(-1)}`;
  const path = (read: (filing: Filing) => number | null) => allYears.map((year) => { const filing = series.find((f) => f.period_end.startsWith(year)); return filing ? read(filing) : null; });
  const net = (f: Filing) => { const assets = at(f, "total-assets"), owed = at(f, "total-liabilities"); return typeof assets === "number" && typeof owed === "number" ? assets - owed : null; };
  const margin = (f: Filing) => { const earned = at(f, "total-revenue"), spent = at(f, "total-expenses"); return typeof earned === "number" && typeof spent === "number" && earned !== 0 ? ((earned - spent) / earned) * 100 : null; };
  const points = (moved: number) => Math.abs(moved) < 0.05 ? "Level" : `${moved > 0 ? "▲ Up" : "▼ Down"} ${Math.abs(moved).toFixed(1)} points`;
  const amended = filer.returns.filter((f) => f.amended_return_marked);
  const facilities = [...new Map(filer.returns.flatMap((f) => f.facilities).map((facility) => [facility.name, facility])).values()];
  const benefitBars = rankedBars(benefitLines.flatMap(([slug, label]) => { const value = at(latest, slug); return typeof value === "number" ? [{ label, value, href: `${paths.commons}?measure=${encodeURIComponent(measure(slug))}&geo_id=${encodeURIComponent("filing-organization:" + ein)}` }] : []; }).sort((a, b) => b.value - a.value), {
    unit: "USD", name: `Community benefit net expense by Schedule H line, fiscal year ended ${ended(latest.period_end)}`,
    caption: `Schedule H Part I, net community benefit expense, fiscal year ended ${ended(latest.period_end)}. Lines can be negative when offsetting revenue exceeds cost. Subtotals and lines can overlap; see the return.`,
  });
  const filings = [...filer.returns].sort((a, b) => a.period_end === b.period_end ? (a.return_id < b.return_id ? 1 : -1) : a.period_end < b.period_end ? 1 : -1);
  const unverified = (unverifiedPaper as { ein: string; unverified_tax_periods: string[] }[]).find((p) => p.ein === ein)?.unverified_tax_periods ?? [];
  return {
    status: 200, title: `${filer.name}: Form 990 finances`,
    content: `<p class="record-kind"><a href="${paths.commons}">Data commons</a> · <a href="${paths.commons}?view=finances">Hospital finances</a></p>
      <h1>${html(filer.name)}</h1>
      <p class="lede">IRS Form 990 filing organization · EIN ${ein}${latest.county_fips ? ` · mails from ${html(countyLabel(latest.county_fips))} County` : ""}. Every amount here covers the whole organization, not one hospital or county.</p>
      <dl class="data-coverage">
        <div><dt>Fiscal years with a return</dt><dd>${series.length}, ended ${ended(series[0]!.period_end)} to ${ended(latest.period_end)}${yearStrip(allYears, yearCells(filer), `${filer.name}: fiscal years with a return, ${allYears[0]} to ${allYears.at(-1)}`)}</dd></div>
        <div><dt>Source</dt><dd>IRS e-file returns${filer.returns.some((f) => f.source_format === "pdf") ? " and verified scans" : ""}</dd></div>
        <div><dt>Amended returns</dt><dd>${amended.length ? html(amended.map((f) => `fiscal year ended ${ended(f.period_end)}`).join("; ")) : "None marked"}</dd></div>
      </dl>
      <h2 class="viz-tiles-title">Fiscal year ended ${ended(latest.period_end)}</h2>
      ${statTiles([
        { label: "Total revenue", value: typeof revenue === "number" ? compact(revenue, "USD") : "Not reported", trend: path((f) => at(f, "total-revenue")), change: changeFrom(revenue, prior && at(prior, "total-revenue"), since), trendName: `Total revenue, ${span}` },
        { label: "Total expenses", value: typeof expenses === "number" ? compact(expenses, "USD") : "Not reported", trend: path((f) => at(f, "total-expenses")), change: changeFrom(expenses, prior && at(prior, "total-expenses"), since), trendName: `Total expenses, ${span}` },
        { label: "Margin", value: typeof revenue === "number" && typeof expenses === "number" ? percent(revenue - expenses, revenue) : "Not reported", trend: path(margin), change: prior && typeof margin(prior) === "number" && typeof margin(latest) === "number" ? `${points(margin(latest)! - margin(prior)!)} from ${since}` : undefined, note: "Revenue less expenses, as a share of revenue", trendName: `Margin, ${span}` },
        { label: "Community benefits", value: typeof benefits === "number" ? compact(benefits, "USD") : "Not reported", trend: path((f) => at(f, "total-community-benefits")), change: changeFrom(benefits, prior && at(prior, "total-community-benefits"), since), note: percent(benefits, expenses) ? `${percent(benefits, expenses)} of expenses · Schedule H net expense` : "Schedule H net expense", trendName: `Community benefits, ${span}` },
        { label: "Net assets", value: typeof net(latest) === "number" ? compact(net(latest)!, "USD") : "Not reported", trend: path(net), change: changeFrom(net(latest), prior && net(prior), since), note: "Assets less liabilities at year end", trendName: `Net assets, ${span}` },
      ])}
      <p class="muted">Each small line runs from ${allYears[0]} to ${allYears.at(-1)}; changes compare with the fiscal year before.</p>
      <div class="viz-pair"><section class="record-section"><h2>Revenue and expenses</h2>
        ${trendChart([line("Revenue", "total-revenue"), line("Expenses", "total-expenses")], { unit: "USD", name: `${filer.name}: total revenue and total expenses by fiscal year`, caption: "Form 990 Part I, total revenue and total expenses. Each point is a fiscal year, placed at the calendar year it ended. A gap means no return is indexed for that year." })}
      </section>
      <section class="record-section"><h2>Assets and liabilities</h2>
        ${trendChart([line("Assets", "total-assets"), line("Liabilities", "total-liabilities")], { unit: "USD", name: `${filer.name}: total assets and total liabilities at fiscal year end`, caption: "Form 990 Part X, at the end of each fiscal year." })}
      </section></div>
      <section class="record-section"><h2>Community benefits</h2>
        ${trendChart([line("Total community benefits", "total-community-benefits")], { unit: "USD", name: `${filer.name}: total community benefits by fiscal year`, caption: "Schedule H Part I, total net community benefit expense." })}
        ${benefitBars ? `<h3>By line, latest fiscal year</h3>${benefitBars}` : ""}
      </section>
      ${facilities.length ? `<section class="record-section"><h2>Reviewed facilities</h2><p class="muted">From Schedule H Part V. This is a reviewed subset of the sites the return lists; the amounts above are not split among them.</p><ul class="plain-list">${facilities.map((f) => `<li>${html(f.name)} <span class="muted">${html(f.city.toLowerCase().replace(/\b[a-z]/g, (l) => l.toUpperCase()))}, ${html(countyLabel(f.county_fips))} County</span></li>`).join("")}</ul></section>` : ""}
      <section class="record-section" id="filings"><h2>Returns</h2>
        <div class="table-scroll"><table class="data-table"><thead><tr><th scope="col">Fiscal period</th><th scope="col">Return</th><th scope="col">Schedule H</th><th scope="col" class="num">Total revenue</th><th scope="col" class="num">Total expenses</th><th scope="col" class="num">Community benefits</th><th scope="col">Source record</th></tr></thead>
        <tbody>${filings.map((f) => `<tr><th scope="row">${f.period_start} to ${f.period_end}</th><td>${sourceForm(f)}${f.amended_return_marked ? ' · <strong class="finance-amended">Amended</strong>' : ""}</td><td>${f.schedule_h_present ? "Included" : "Not included"}</td><td class="num">${money(at(f, "total-revenue"))}</td><td class="num">${money(at(f, "total-expenses"))}</td><td class="num">${money(at(f, "total-community-benefits"))}</td><td><a href="${html(filingRecord(paths.api, f))}">${html(f.return_id)}</a></td></tr>`).join("")}</tbody></table></div>
        ${unverified.length ? `<p class="muted">Paper returns are indexed for ${unverified.length} more tax periods (${html(unverified.map((p) => `${p.slice(0, 4)}-${p.slice(4)}`).join(", "))}). Their values are not verified, so none are shown.</p>` : ""}
      </section>
      <p><a href="${paths.commons}?view=measures&dataset=regional%3A${dataset}">Every Form 990 and Schedule H field</a> for this and the other filers is in the measure list. A blank amount means the return left it blank; it is not zero.</p>
      <p class="data-source">Source: Internal Revenue Service, Tax Exempt Organization Search. County is the filing organization's mailing county. All dollar amounts cover the filing organization. Values are reformatted, not changed.</p>`,
  };
}

export function financeView(db: Db, all: All, params: URLSearchParams, paths: { commons: string; api: string }, reviewedCounties: { fips: string; name: string }[]): Promise<View> {
  const filer = params.get("filer");
  return filer ? profile(db, all, filer.replace(/\D/g, "").slice(0, 9), paths) : hub(db, all, paths, reviewedCounties);
}
