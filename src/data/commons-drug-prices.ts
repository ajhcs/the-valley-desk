import type { CommonsDb } from "./commons";
import { changeFrom, figureBand, quarterStrip, ratioLedger, sparkline, type RatioMark, type RatioRow, type Tile } from "./commons-charts";
import { unifiedData } from "./commons-unified";
import { codeConcept, codeSystems, drugCrosswalkSource, publicIndexTitle } from "./commons-code-concepts";
import { codeExamples } from "./commons-code-examples";
import type { Filing } from "./commons-code-filings";
import { exactNdcInput, findNdcPackageNames } from "./ndc-package-names";
import originalCodeAudit from "../../scripts/regional-data/code-meanings/price-files.json";
import { codeReader, exactCodeMatches, readCodeIndex, readCodePanel, readDrugPricePage } from "./code-meanings";
import { countyFull, countyNames, QueryError } from "./commons-query";
import { countyComparison, negotiatedExclusions } from "./drug-county-comparison";
import { minimumPublishers } from "./drug-price-minimum";
import { count, html } from "../ingest/public-directory-ui";
import drugUses from "./drug-uses.json";
import payerInsurers from "./drug-payer-insurers.json";
import codeSources from "../../scripts/regional-data/code-meanings/sources.json";

// The drug price views of the Commons pricing design (D1–D6): hospital amounts per HCPCS billing unit
// as ratios to Medicare's Part B payment limit, drawn with ratioLedger. Each page uses the same
// active-release evidence as the matching API answer. The view picks, orders and formats what
// the loader computed and adds no totals of its own. No script is needed: filters are one GET form, and
// ledger rows carry data-tip readouts for public/directory-charts.js.

type Row = Record<string, unknown>;
type Result = { status: number; title: string; content: string };
type Plan = "" | "other" | "medicare" | "medicaid";
type Order = "" | "spending" | "median" | "spread" | "name";
type State = { drug?: string; file?: string; q?: string; plan: Plan; amounts: "" | "cost"; county?: string; order: Order; all: boolean };
type Option = [value: string, label: string];
type DrugUse = { code: string; brand: string; ingredient: string; exampleUse: string; sourceUrl: string; sourceName: string; asOf: string; locator: string };

export const drugPricesView = "drug-prices";
export const codesView = "codes";
const base = "/discover/data";
const api = "/api/data/v1";
const title = "Drug prices against Medicare";
const drugPattern = /^[A-Za-z0-9]{1,16}$/;
const filePattern = /^[a-f0-9]{16}$/;
const codePattern = /^[A-Za-z0-9][A-Za-z0-9.-]{0,15}$/;
/** The overview ledger opens on the 30 drugs with the most 2024 Part B spending. */
const firstRows = 30;
const searchLimit = 160;
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const usesByCode = new Map<string, DrugUse[]>();
for (const row of drugUses as DrugUse[]) {
  const examples = usesByCode.get(row.code) ?? [];
  examples.push(row);
  usesByCode.set(row.code, examples);
}
const spendingSource = codeSources.sources.find(s => s.id === "partb-spending-dy2024")?.url;

const planLabels: Record<Plan, string> = { "": "All plan types", other: "Commercial and other", medicare: "Medicare plans", medicaid: "Medicaid plans" };
const planMark: Record<Exclude<Plan, "">, RatioMark> = { other: "other", medicare: "medicare", medicaid: "medicaid" };
const planKind: Record<Exclude<Plan, "">, string> = { other: "negotiated_other", medicare: "negotiated_medicare", medicaid: "negotiated_medicaid" };
const planField: Record<Exclude<Plan, "">, string> = { other: "commercial", medicare: "medicare", medicaid: "medicaid" };
const planHead: Record<Exclude<Plan, "">, string> = { other: "Commercial and other median", medicare: "Medicare plans median", medicaid: "Medicaid plans median" };
const planTip: Record<Exclude<Plan, "">, string> = { other: "Commercial and other", medicare: "Medicare plans", medicaid: "Medicaid plans" };

// The cautions of design section 9, worded once.
const caution = {
  ratio: "Each amount per HCPCS billing unit ÷ Medicare's Part B limit for its quarter.",
  separate: "Charges, cash prices and negotiated rates are separate marks, never added together.",
  band: "To screen for possible unit errors, we include gross charges from 0.8–40× and other amounts from 0.25–40×.",
  bill: "A listed rate is what the hospital’s file posts, not what anyone paid or a patient owes, and a ratio is not an acquisition cost.",
  estimate: "ESTIMATE. Not an acquisition cost.",
  ccr: "Not what was paid. Each estimate multiplies a charge by one drug cost-to-charge ratio for the whole hospital from its cost report (fiscal year shown on each hospital file), not a ratio for this drug.",
  awp: "AWP means average wholesale price. The ASP lines do not apply to AWP limits.",
  coinsurance: "Coinsurance applies after the Part B deductible.",
} as const;
function priceMethods(caption: string, awp: boolean, coinsurance = false) {
  const notes = [caution.bill, ...(awp ? [caution.awp] : []), ...(coinsurance ? [caution.coinsurance] : [])];
  return `<details class="methods"><summary>Methods</summary><p>${caption}</p>${notes.map(text => `<p class="caution-line">${html(text)}</p>`).join("")}</details>`;
}

// ---- small readers: the bodies are JSON, so every field is checked before it is drawn.
const str = (v: unknown): string => typeof v === "string" ? v : "";
const obj = (v: unknown): Row => v && typeof v === "object" && !Array.isArray(v) ? v as Row : {};
const list = (v: unknown): Row[] => Array.isArray(v) ? v.filter((x): x is Row => Boolean(x) && typeof x === "object" && !Array.isArray(x)) : [];
const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
/** A figure the loader wrote as a decimal string or a number; undefined when missing. */
const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
/** A ratio the chart can place: positive and finite. */
const ratio = (v: unknown) => { const n = num(v); return n !== undefined && n > 0 ? n : undefined; };
const times = (v: number | undefined) => v === undefined ? "—" : `${v.toFixed(2)}×`;
const usd = (v: number) => "$" + v.toLocaleString("en-US", v >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumSignificantDigits: 3 });
const quarterName = (key: string) => {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  return m ? `${months[Number(m[2]) - 1]} ${m[1]}` : key;
};
/** The key of the calendar quarter a day falls in: payment limits change on January, April, July and October 1. */
const quarterOf = (day: Date) => `${day.getUTCFullYear()}-${String(Math.floor(day.getUTCMonth() / 3) * 3 + 1).padStart(2, "0")}`;
/** "1 MG" → "1 mg", "10 ML" → "10 mL". */
const dosage = (v: unknown) => str(v).toLowerCase().replace(/\bml\b/g, "mL").replace(/\biu\b/g, "IU").trim();
const ndcLabel = (ndc: string) => /^\d{11}$/.test(ndc) ? `${ndc.slice(0, 5)}-${ndc.slice(5, 9)}-${ndc.slice(9)}` : ndc;
const words = (v: string) => v.replaceAll("_", " ");
const a = (href: string, label: string) => `<a href="${html(href)}">${html(label)}</a>`;
const section = (label: string, scope: string, body: string, id = "") =>
  `<section class="record-section"${id ? ` id="${id}"` : ""}><h2 class="label-row">${html(label)}${scope ? `<span class="section-scope">${scope}</span>` : ""}</h2>${body}</section>`;
const insight = (spans: string[]) => spans.some(Boolean) ? `<p class="insight">${spans.filter(Boolean).map((s) => `<span>${s}</span>`).join("")}</p>` : "";
const muted = (text: string) => `<p class="muted">${text}</p>`;
/** A filing counts in every county it covers (older cards carry only the home county). */
const inCounty = (f: Row, county: string | undefined) => !county || f.county_fips === county || strings(f.counties).includes(county);
const drugName = (d: Row) => str(d.brand) || str(d.generic) || str(d.code) || str(d.drug);
const rowCode = (d: Row) => str(d.code) || str(d.drug);

function drugSearch(drugs: Row[], q: string | undefined) {
  if (!q) return drugs;
  const terms = q.toLowerCase().split(/\s+/);
  return drugs.filter(d => {
    const code = rowCode(d);
    const examples = usesByCode.get(code) ?? [];
    const descriptions = [str(d.brand), str(d.generic), code, ...examples.flatMap(row => [row.brand, row.ingredient, row.exampleUse])];
    const searchable = descriptions.join(" ").toLowerCase();
    return terms.every(term => searchable.includes(term));
  });
}

function labelUses(code: string) {
  const rows = usesByCode.get(code);
  if (!rows?.length) return "";
  return `<details class="drug-labels" open><summary>Example uses from FDA labeling</summary>
    <ul>${rows.map(row => `<li><strong>${html(row.brand)}</strong><p>${html(row.exampleUse)}</p>
      <small>${a(row.sourceUrl, row.sourceName)}<span>${html(row.locator)}. Label dated <time datetime="${html(row.asOf)}">${html(row.asOf)}</time>.</span></small></li>`).join("")}</ul></details>`;
}

function drugNotes(state: State, period?: string) {
  const payment = period && codeSources.sources.find(source => source.kind === "asp_limits" && source.effective_from?.startsWith(period));
  const source = payment && a(payment.url, `CMS payment file for ${quarterName(period!)}`);
  return `<details class="drug-methods" id="drug-methods"><summary>How prices are calculated</summary>
    <p>A ratio of 1× means the hospital amount per billing unit equals the Medicare Part B payment limit for that unit. The comparison uses the quarter of the filing’s reported update date. Undated filings use the quarter in effect on December 15, 2026.</p>
    <p>We compare the billing unit, the stated quantity and package sizes where available. The screening range helps select a plausible quantity. An amount with no supported conversion receives no ratio.</p>
    <p>We take the median of eligible negotiated line ratios under each publisher name, then the median across at least three names. A name can cover several hospitals. Different names may share a price list. ${html(negotiatedExclusions)} Where the file names plans, lines with no stated type count only in the pooled median. Many files list a large insurer’s HMO or PPO without saying whether it is commercial, so the commercial and other figure can leave out some of the region’s biggest plans. Where we keep only grouped rates, the commercial and other group also includes lines with no stated type. ASP means average sales price. The chart separates gross charges, cash prices and negotiated rates. Estimated costs use a hospital’s drug cost-to-charge ratio from its cost report.</p>
    <ul class="drug-links">${state.file ? `<li>${a(`${base}?view=prices&file=${state.file}`, "Hospital price filing")}</li>` : ""}${source ? `<li>${source}</li>` : ""}${spendingSource ? `<li>${a(spendingSource, "CMS 2024 Part B spending data")}</li>` : ""}</ul></details>`;
}

function exportsFor(path: string) {
  return `<ul class="drug-links" aria-label="Unfiltered data exports"><li>Unfiltered data</li><li>${a(api + path + (path.includes("?") ? "&" : "?") + "format=csv", "CSV")}</li><li>${a(api + path, "JSON")}</li></ul>`;
}

function resultCount(state: State, matching: number, shown: number, population: string) {
  const noun = matching === 1 ? "drug" : "drugs";
  const query = state.q ? ` matching “${html(state.q)}”` : "";
  const label = shown < matching ? `Showing ${count(shown)} of ${count(matching)} ${noun}` : `${count(matching)} ${noun}`;
  return `<div class="drug-result-count"><p><strong>${label}${query}</strong>${population ? `<span>${html(population)}</span>` : ""}</p>
    ${shown < matching ? a(pageUrl(state, { all: true }) + "#drugs", `Show all ${count(matching)} ${state.q ? "matches" : "drugs"}`) : ""}
    ${state.q ? a(pageUrl(state, { q: undefined }), "Clear search") : ""}</div>`;
}

function searchMatches(rows: Row[], state: State) {
  if ((!state.q && !state.all) || !rows.length) return "";
  const terms = state.q?.toLowerCase().split(/\s+/);
  return `<ul class="drug-matches" aria-label="${state.q ? "Matching drugs" : "All drugs"}">${rows.map(row => {
    const code = rowCode(row);
    const name = drugName(row);
    const examples = usesByCode.get(code) ?? [];
    const example = terms && examples.find(entry => terms.every(term => entry.exampleUse.toLowerCase().includes(term)));
    const ingredient = str(row.generic) || examples[0]?.ingredient;
    return `<li>${a(link(state, { drug: code, file: state.file }), name)} <span>${html(code)}</span>
      ${ingredient && ingredient.toLowerCase() !== name.toLowerCase() ? `<p>${html(ingredient)}</p>` : ""}
      ${example ? `<p>${html(example.exampleUse)} ${a(example.sourceUrl, example.sourceName)}</p>` : ""}</li>`;
  }).join("")}</ul>`;
}

function searchComparison(state: State, ledger: string, shown: number, matching: number) {
  if (!ledger || !state.q && !state.all) return ledger;
  const label = shown < matching ? `Compare the first ${count(shown)} drugs by price` : "Compare these drugs by price";
  return `<details class="drug-methods"><summary>${label}</summary>${ledger}</details>`;
}

function table(caption: string, head: string[], rows: string[][], numeric: number[] = [], rowHeader = 1) {
  if (!rows.length) return "";
  const cell = (v: string, i: number) => i === rowHeader ? `<th scope="row">${v}</th>` : `<td${numeric.includes(i) ? ' class="num"' : ""}>${v}</td>`;
  return `<details class="use-snippet"><summary>${html(caption)}</summary><div class="table-scroll"><table class="data-table"><thead><tr>${head.map((h, i) => `<th${numeric.includes(i) ? ' class="num"' : ""} scope="col">${html(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map(cell).join("")}</tr>`).join("")}</tbody></table></div></details>`;
}

// ---- state, addresses and navigation

function readState(params: URLSearchParams): State {
  const pick = <T extends string>(name: string, allowed: readonly T[]): T => {
    const v = params.get(name) ?? "";
    if (!(allowed as readonly string[]).includes(v)) throw new QueryError(`${name} must be one of ${allowed.filter(Boolean).join(", ")}.`);
    return v as T;
  };
  const drug = params.get("drug") || undefined;
  if (drug !== undefined && !drugPattern.test(drug)) throw new QueryError("Invalid drug code.");
  const file = params.get("file") || undefined;
  if (file !== undefined && !filePattern.test(file)) throw new QueryError("Invalid price file.");
  const rawCounty = params.get("county") || "";
  const county = rawCounty ? Object.keys(countyNames).find((f) => f === rawCounty || countyNames[f]!.toLowerCase() === rawCounty.trim().toLowerCase().replace(/ county$/, "")) : undefined;
  if (rawCounty && !county) throw new QueryError(`county must be one of the nine counties (${Object.values(countyNames).join(", ")}).`);
  const q = params.get("q")?.trim();
  if (q && q.length > searchLimit) throw new QueryError(`Drug search must use ${searchLimit} characters or fewer.`);
  return {
    drug: drug?.toUpperCase(), file, county, q: !drug && q ? q : undefined,
    plan: pick("plan", ["", "other", "medicare", "medicaid"] as const),
    amounts: pick("amounts", ["", "cost"] as const),
    order: pick("order", ["", "spending", "median", "spread", "name"] as const),
    all: params.get("rows") === "all",
  };
}

function pageUrl(state: State, changes: Partial<State> = {}) {
  const s = { ...state, ...changes };
  const p = new URLSearchParams({ view: drugPricesView });
  if (s.drug) p.set("drug", s.drug);
  if (s.file) p.set("file", s.file);
  if (s.plan) p.set("plan", s.plan);
  if (s.amounts) p.set("amounts", s.amounts);
  if (s.county) p.set("county", s.county);
  if (s.order) p.set("order", s.order);
  if (s.q) p.set("q", s.q);
  if (s.all) p.set("rows", "all");
  return `${base}?${p}`;
}
/** Links between drug pages keep the plan type, amounts and county; order and rows belong to one ledger. */
const link = (state: State, changes: Partial<State>) =>
  pageUrl({ plan: state.plan, amounts: state.amounts, county: state.county, order: "", all: false }, changes);

/** Show controls that affect this view. Preserve fixed selections on GET. */
function filterRow(state: State, drugs: Option[], files: Option[], orders: Option[]) {
  const option = (value: string, label: string, current = "") => `<option value="${html(value)}"${value === current ? " selected" : ""}>${html(label)}</option>`;
  const select = (label: string, name: string, choices: Option[], current = "") =>
    `<label><span>${label}</span><select name="${name}">${choices.map(([v, l]) => option(v, l, current)).join("")}</select></label>`;
  const withCurrent = (choices: Option[], current: string | undefined, fallback: string) =>
    current && !choices.some(([v]) => v === current) ? [...choices, [current, fallback] as Option] : choices;
  const fixed = (name: string, value?: string) => value ? `<input type="hidden" name="${name}" value="${html(value)}">` : "";
  const lines = state.drug && state.file;
  const search = !state.drug;
  const filtering = state.plan || state.county || state.amounts || state.order;
  return `<div class="drug-filters">
    <form class="rr-form is-row" action="${base}" method="get"><input type="hidden" name="view" value="${drugPricesView}">${fixed("rows", state.all ? "all" : undefined)}
    ${search ? `<label class="drug-search"><span>Search drugs</span><input name="q" type="search" maxlength="${searchLimit}" value="${html(state.q ?? "")}" placeholder="Name, billing code or use"></label>` : ""}
    <details class="drug-filter-options"${!search || filtering ? " open" : ""}><summary>Filter prices</summary><div class="drug-filter-fields">
    ${lines ? fixed("drug", state.drug) : select("Drug", "drug", [["", "All drugs"], ...withCurrent(drugs, state.drug, state.drug ?? "")], state.drug)}
    ${lines ? fixed("file", state.file) : select("Hospital", "file", [["", "All hospital files"], ...withCurrent(files, state.file, state.file ?? "")], state.file)}
    ${select("Plan type", "plan", (Object.keys(planLabels) as Plan[]).map((k) => [k, planLabels[k]]), state.plan)}
    ${lines ? "" : select("Amounts", "amounts", [["", "All amounts"], ["cost", "Estimated cost"]], state.amounts)}
    ${state.file ? fixed("county", state.county) : select("County", "county", [["", "All nine counties"], ...Object.entries(countyNames)], state.county)}
    ${select("Order", "order", orders.filter(([v]) => v !== "spread" || (!state.county || state.drug || state.file) && (!state.amounts || !state.drug && !state.file)), state.order)}</div></details>
    <button class="button primary" type="submit">${search ? "Search" : "Apply"}</button></form></div>`;
}
const drugOrders: Option[] = [["", "Part B spending"], ["name", "Drug name"], ["median", "Median"], ["spread", "Overall spread"]];
const fileOrders: Option[] = [["", "Median"], ["spread", "Overall spread"], ["name", "Hospital name"]];
const lineOrders: Option[] = [["", "Insurer and payer"], ["median", "Median"]];

// ---- ordering: missing values sort last; the sort never changes which figure is shown.

function ordered<T>(rows: T[], value: (row: T) => number | undefined, direction: 1 | -1) {
  return rows.map((row, i) => ({ row, i, v: value(row) })).sort((p, q) =>
    p.v === undefined ? (q.v === undefined ? p.i - q.i : 1) : q.v === undefined ? -1 : (p.v - q.v) * direction || p.i - q.i).map((x) => x.row);
}
const spread = (low: number | undefined, high: number | undefined) => low !== undefined && high !== undefined ? high / low : undefined;

// ---- rollups of one hospital file: { kind: {lines, amounts, min_ratio, median_of_line_medians, max_ratio} }

const kindOf = (kinds: Row, kind: string) => obj(kinds[kind]);
const kindMedian = (kinds: Row, kind: string) => ratio(kindOf(kinds, kind).median_of_line_medians);
const kindLines = (kinds: Row, kind: string) => num(kindOf(kinds, kind).lines);
const lines = (n: number | undefined) => n === undefined ? "" : ` (${count(n)} ${n === 1 ? "line" : "lines"})`;
const noMedianKinds = [["negotiated_self_pay", "self-pay"], ["negotiated_supplement", "Medigap"], ["negotiated_military", "military, VA and other federal programs"]] as const;

/** One ledger row for a hospital file's rollup (D2) or a drug's rollup at one file (D3). */
function rollupRow(kinds: Row, cost: number | undefined, state: State, head: { label: string; href?: string; rank?: number; code?: string; awp?: boolean; tip: string }): RatioRow & { sortValue?: number; spreadValue?: number } {
  const neg = kindOf(kinds, "negotiated");
  const range = [ratio(neg.min_ratio), ratio(neg.max_ratio)] as const;
  const tips = [head.tip];
  const marks: RatioRow["marks"] = [];
  if (state.amounts === "cost") {
    if (cost !== undefined) marks.push({ kind: "cost", value: cost });
    tips.push(cost !== undefined ? `Estimated cost: ${times(cost)} (estimate, not an acquisition cost)` : "No cost report mapped");
    return { ...head, marks, value: times(cost), tip: tips.join("\n"), empty: "No cost report mapped", sortValue: cost, spreadValue: undefined };
  }
  const plans = state.plan ? [state.plan] : (["other", "medicare", "medicaid"] as const);
  for (const plan of plans) {
    const m = kindMedian(kinds, planKind[plan]);
    if (m !== undefined) marks.push({ kind: planMark[plan], value: m });
    if (m !== undefined) tips.push(`${planTip[plan]}: ${times(m)}${lines(kindLines(kinds, planKind[plan]))}`);
  }
  for (const [kind, mark, name] of [["cash", "cash", "Cash"], ["gross", "gross", "Gross charge"]] as const) {
    const m = kindMedian(kinds, kind);
    if (m !== undefined) { marks.push({ kind: mark, value: m }); tips.push(`${name}: ${times(m)}${lines(kindLines(kinds, kind))}`); }
  }
  if (cost !== undefined) { marks.push({ kind: "cost", value: cost }); tips.push(`Estimated cost: ${times(cost)} (estimate)`); }
  const apart = noMedianKinds.filter(([kind]) => kindLines(kinds, kind)).map(([kind, name]) => `${name} ${count(kindLines(kinds, kind)!)}`);
  if (apart.length) tips.push(`Outside the pooled median: ${apart.join(" · ")}`);
  const shown = kindMedian(kinds, planKind[state.plan || "other"]);
  return {
    ...head, marks, value: times(shown), tip: tips.join("\n"),
    ...(!state.plan && range[0] !== undefined && range[1] !== undefined ? { range: [range[0], range[1]] as [number, number] } : {}),
    sortValue: shown, spreadValue: spread(range[0], range[1]),
  };
}

function legendFor(state: State, overview = false): RatioMark[] {
  if (state.amounts === "cost") return ["cost"];
  if (overview) return [state.county ? "negotiated" : state.plan ? planMark[state.plan] : "negotiated", ...(state.county ? [] : ["cash", "gross"] as RatioMark[])];
  return [...(state.plan ? [planMark[state.plan]] : ["other", "medicare", "medicaid"] as RatioMark[]), "cash", "gross", "cost"];
}

// ---- pages that are not drawn

const page = (status: number, heading: string, body: string, titleText = title): Result =>
  ({ status, title: titleText, content: `<div class="rr-view pricing-view">${heading}${body}</div>` });
const srTitle = (text: string) => `<h1 class="sr-only">${html(text)}</h1>`;
const notLoaded = () => page(503, srTitle(title), muted(`Drug price ratios are not loaded right now. Try again shortly, or browse the ${a(`${base}?view=prices`, "hospital price files")}.`));
const clear = (message: string, status = 400) => page(status, srTitle(title), muted(`${html(message)} ${a(`${base}?view=${drugPricesView}`, "All drugs")}`));
// ---- D1 and D5: the drug ledger and the figure band (the overview row)

function overviewBand(body: Row): string {
  const f = obj(body.figures), index = obj(f.limit_index);
  const tiles: Tile[] = [];
  const below = strings(f.negotiated_below_1).length;
  const negMedian = ratio(f.negotiated_median_drug);
  if (negMedian !== undefined) tiles.push({ label: "Negotiated median vs. Medicare", value: times(negMedian),
    note: `${count(below)} of ${count(num(f.drugs_with_negotiated) ?? 0)} drugs below 1×` });
  const trend = strings(index.index).map((v) => num(v) ?? null);
  const quarters = strings(index.quarters);
  const change = num(index.change);
  if (change !== undefined && trend.length > 1) {
    const pct = change * 100;
    tiles.push({ label: "Median limit change", value: `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`, trend,
      trendName: `Median Part B limit index, ${quarterName(quarters[0] ?? "")}–${quarterName(quarters.at(-1) ?? "")}`,
      change: `Since ${quarterName(quarters[0] ?? "")}`,
      note: `${count(num(index.drugs) ?? 0)} drugs priced in all ${quarters.length} quarters` });
  }
  const share = num(f.spending_share);
  tiles.push({ label: "Drugs with a ratio", value: `${count(num(f.drugs_with_ratio) ?? 0)} of ${count(num(f.drugs) ?? 0)}`,
    note: share !== undefined ? `${count(num(f.drugs) ?? 0)} drugs cover ${Math.round(share * 100)}% of 2024 Part B drug spending` : "" });
  tiles.push({ label: "Files with ratios", value: `${count(num(f.files_with_ratios) ?? 0)} of ${count(num(f.files) ?? 0)}`,
    note: `${num(f.price_lists) !== undefined ? `${count(num(f.price_lists)!)} different price lists, ` : ""}${count(num(f.payer_lines) ?? 0)} price lines including gross charges and cash prices` });
  const details = tiles.filter(t => t.note).map(t => `<dt>${html(t.label)}</dt><dd>${html(t.note!)}</dd>`).join("");
  const summary = tiles.map(t => ({ ...t, note: undefined }));
  return figureBand(summary) + `<details class="methods"><summary>Coverage</summary><dl>${details}</dl></details>`;
}

function countyChecks(body: Row, county: string, matches: Row[], state: State) {
  if (!obj(obj(body.by_county)[county]).negotiated) return muted("County results are unavailable for this release.");
  const data = countyComparison(body, county);
  const results = new Map(data.comparisons.map(row => [row.code, row]));
  const rows = matches.map(d => results.get(str(d.code))!).filter(Boolean);
  const describe = (n: number | null, value: string | null) => n === null ? "Unknown" : n === 0 ? "No eligible line"
    : `${n} · ${n < minimumPublishers ? "median withheld" : times(ratio(value))}`;
  const details = data.files ? table("Compare the counting rules for each drug",
    ["Code", "Drug", "Publisher names · median", "Kindred grouped · median", "Filing counties only · median", "Eligible files", "Distinct lists"],
    rows.map(r => [html(r.code), a(link(state, { drug: r.code }), str(r.brand) || r.code), describe(r.publisher_names, r.median),
      describe(r.grouped_publishers, r.grouped_median), describe(r.filing_publishers, r.filing_median),
      String(r.eligible_files?.length ?? "—"), String(r.distinct_lists ?? "—")]), [5, 6]) : "";
  const checked = rows.filter(r => r.review_date);
  const joined = checked.length && data.review ? `<p>The two ${a(data.review.source, "Kindred locations")} share reporting number 392027 and all ${data.review.matched_rows} extracted rows. Their publisher names count separately. We could not establish whether they negotiated independently. The grouped calculation keeps both files and counts one name. Reviewed ${html(data.review.date)}.</p>` : "";
  const first = checked[0] ?? rows.find(row => row.provider_home_only?.length) ?? rows[0];
  const example = first ? `<p><strong>${a(link(state, { drug: first.code }), (str(first.brand) + " " + first.code).trim())}</strong> · ${describe(first.publisher_names, first.median)}${first.review_date ? ` · Kindred grouped ${describe(first.grouped_publishers, first.grouped_median)}` : ""}${first.provider_home_only?.length ? ` · Filing counties only ${describe(first.filing_publishers, first.filing_median)}` : ""}</p>` : "";
  const filesById = new Map(list(body.files).map(f => [str(f.file), f]));
  const home = data.files?.filter(f => f.membership === "provider_home_only" &&
    (!state.q || rows.some(r => r.provider_home_only?.includes(f.file)))) ?? [];
  const related = data.files?.filter(f => f.membership === "outside_region" && f.counties?.includes(county)) ?? [];
  const href = api + "/drug-prices?county=" + county;
  return `<p>County results count publisher names, including filings linked through a reporting provider’s home county. The median requires three names. Each comparison shows the count followed by the ratio to Medicare’s limit.</p>
    ${example}${joined}${home.length ? `<p>Linked only through the provider’s home county · ${home.map(f => a(link(state, { file: f.file }), (str(filesById.get(f.file)?.display_name) || f.publisher) + " (" + (f.counties ?? []).map(countyFull).join(", ") + ")")).join(", ")}</p>` : ""}
    ${related.length ? `<p>Files covering a local site with a reporting hospital outside the region are excluded · ${related.map(f => a(link(state, { file: f.file }), f.publisher)).join(", ")}</p>` : ""}
    ${details}<ul class="drug-links"><li>All county drug comparisons</li><li>${a(href + "&format=csv", "CSV")}</li><li>${a(href, "JSON with filing sources")}</li></ul>`;
}

function overviewPage(body: Row, state: State): Result {
  const drugs = list(body.drugs);
  const files = list(body.files).filter(f => inCounty(f, state.county));
  const county = state.county ? obj(obj(body.by_county)[state.county]) : undefined;
  const countyMedians = obj(county?.negotiated);
  const cost = state.amounts === "cost";
  const where = state.county ? `${countyFull(state.county)}` : "";
  // The figure each row is sorted and labelled by; "—" when the header's figure is missing.
  const valueOf = (d: Row) => cost ? ratio(d.cost_median)
    : state.county ? ratio(obj(countyMedians[str(d.code)]).median)
    : state.plan ? ratio(d[`${planField[state.plan]}_median`]) : ratio(d.neg_median);
  // D135: where fewer than three publishers stand behind a figure, the count replaces the median; a drug with none has no row figure.
  const publishersOf = (d: Row) => state.county ? num(obj(countyMedians[str(d.code)]).publishers) : num(d[`${state.plan ? planField[state.plan] : "neg"}_publishers`]);
  const valueText = (d: Row, separateCount = false) => {
    const v = valueOf(d), n = publishersOf(d);
    if (v !== undefined) return times(v);
    if (!n) return "—";
    // The data table already has a count column. In the chart the count replaces a withheld median.
    return separateCount ? "Withheld" : `${count(n)} ${n === 1 ? "name" : "names"}`;
  };
  const spreadOf = (d: Row) => cost ? spread(ratio(d.cost_min), ratio(d.cost_max)) : spread(ratio(d.neg_min), ratio(d.neg_max));
  // D5 lists the drugs with an estimate; D1 keeps every drug, with "No comparable price" where it has none.
  const pool = drugSearch(cost ? drugs.filter((d) => ratio(d.cost_median) !== undefined) : drugs, state.q);
  const sorted = state.order === "median" ? ordered(pool, valueOf, 1) : state.order === "spread" ? ordered(pool, spreadOf, -1)
    : state.order === "name" ? [...pool].sort((p, q) => drugName(p).localeCompare(drugName(q))) : pool;
  const shown = sorted.slice(0, firstRows);
  const matches = state.all ? sorted : shown;
  const rows: RatioRow[] = shown.map((d) => {
    const code = str(d.code), awp = d.awp === true, name = drugName(d);
    const v = valueOf(d);
    const head = { label: name, href: link(state, { drug: code }), rank: num(d.rank), code, awp };
    if (cost) {
      const hospitals = num(d.cost_hospitals);
      return { ...head, empty: "No comparable price", marks: v !== undefined ? [{ kind: "cost" as const, value: v }] : [], value: times(v), count: hospitals,
        ...(ratio(d.cost_min) !== undefined && ratio(d.cost_max) !== undefined ? { range: [ratio(d.cost_min)!, ratio(d.cost_max)!] as [number, number], rangeKind: "cost" as const } : {}),
        tip: `${name} ${code}\nEstimated cost ${times(v)} of the limit, median of ${count(hospitals ?? 0)} hospitals (${times(ratio(d.cost_min))}–${times(ratio(d.cost_max))})\nEstimate, not an acquisition cost` };
    }
    if (state.county) {
      const publishers = num(obj(countyMedians[code]).publishers);
      return { ...head, marks: v !== undefined ? [{ kind: "negotiated" as const, value: v }] : [], value: valueText(d), count: v === undefined ? undefined : publishers,
        empty: publishers ? `Fewer than ${minimumPublishers} publisher names: no median` : "No negotiated line in this county",
        tip: `${name} ${code}\n${where}: negotiated ${times(v)}${publishers ? ` (${count(publishers)} ${publishers === 1 ? "publisher name" : "publisher names"})` : ""}\nRegion: ${times(ratio(d.neg_median))}` };
    }
    const marks: RatioRow["marks"] = [];
    const tips = [`${name} ${code}`];
    const median = (field: string) => ratio(d[`${field}_median`]);
    const describe = (label: string, field: string) => {
      const n0 = num(d[`${field}_publishers`]);
      if (median(field) === undefined && n0 !== undefined) { tips.push(`${label}: ${count(n0)} ${n0 === 1 ? "publisher name" : "publisher names"}, no median`); return; }
      const m = median(field), low = ratio(d[`${field}_min`]), high = ratio(d[`${field}_max`]), n = num(d[`${field}_publishers`]);
      if (m === undefined) return;
      const about = [low !== undefined && high !== undefined ? `${times(low)}–${times(high)}` : "", n !== undefined ? `${count(n)} ${n === 1 ? "publisher name" : "publisher names"}` : ""].filter(Boolean);
      tips.push(`${label}: ${times(m)}${about.length ? ` (${about.join(", ")})` : ""}`);
    };
    if (state.plan) {
      const m = median(planField[state.plan]);
      if (m !== undefined) marks.push({ kind: planMark[state.plan], value: m });
      describe(planTip[state.plan], planField[state.plan]);
    } else {
      const m = median("neg");
      if (m !== undefined) marks.push({ kind: "negotiated", value: m });
      describe("Negotiated", "neg");
    }
    if (median("cash") !== undefined) marks.push({ kind: "cash", value: median("cash")! });
    describe("Cash", "cash");
    if (median("gross") !== undefined) marks.push({ kind: "gross", value: median("gross")! });
    describe("Gross charge", "gross");
    const low = ratio(d.neg_min), high = ratio(d.neg_max);
    return { ...head, marks, value: valueText(d), tip: tips.join("\n"),
      ...(marks.length ? {} : { empty: v === undefined && publishersOf(d) !== undefined ? `Fewer than ${minimumPublishers} publisher names: no median` : "No comparable price" }),
      ...(!state.plan && low !== undefined && high !== undefined ? { range: [low, high] as [number, number] } : {}) };
  });
  const awpShown = shown.some((d) => d.awp === true);
  const valueHead = cost ? "Hospital median" : state.county ? `${countyNames[state.county]} median` : state.plan ? planHead[state.plan] : "Negotiated median";
  const caption = cost
    ? `${html(caution.estimate)} A hospital's median gross charge per billing unit × its drug cost-to-charge ratio from its latest cost report, ÷ the limit. ${html(caution.ccr)} ${count(num(obj(body.estimated_cost).hospitals) ?? 0)} hospitals have an estimate. The bar spans hospitals; the tick is their median.`
    : `${html(caution.ratio)} ${html(caution.separate)} ${html(caution.band)}`;
  const ledger = ratioLedger([{ rows }], {
    name: cost ? "Estimated hospital drug cost against Medicare's payment limit" : `${where ? where + ": " : ""}Part B drugs, hospital amounts per billing unit against Medicare's payment limit`,
    valueHead, caption: priceMethods(caption, awpShown && !cost), legend: legendFor(state, true),
    rangeNote: cost ? "Estimated cost range across hospitals" : !state.plan && !state.county ? "Negotiated range across publisher names" : undefined,
    axisName: cost ? "Estimated cost ÷ Medicare limit" : undefined,
  });
  const scope = cost ? `${count(pool.length)} ${pool.length === 1 ? "drug" : "drugs"} with an estimate`
    : state.county ? `${where}, ${count(num(county?.files) ?? 0)} hospital files`
    : `Delaware Valley hospital filings`;
  const result = (d: Row) => a(link(state, { drug: str(d.code) }), drugName(d));
  const dataTable = state.county && !cost
    ? table("Same data as a table", ["Rank", "Drug", "Code", valueHead, "Publisher names"],
      shown.map(d => [String(num(d.rank) ?? ""), result(d), html(str(d.code)), valueText(d, true), String(num(obj(countyMedians[str(d.code)]).publishers) ?? "—")]), [0, 3, 4])
    : cost
    ? table("Same data as a table", ["Rank", "Drug", "Code", "Estimated cost, median", "Range", "Hospitals"],
      shown.map((d) => [String(num(d.rank) ?? ""), result(d), html(str(d.code)), times(ratio(d.cost_median)), `${times(ratio(d.cost_min))}–${times(ratio(d.cost_max))}`, count(num(d.cost_hospitals) ?? 0)]), [0, 3, 4, 5])
    : table("Same data as a table", ["Rank", "Drug", "Code", valueHead, "All plans range", "Cash", "Gross", "Publisher names"],
      shown.map((d) => [String(num(d.rank) ?? ""), result(d), html(`${d.awp === true ? "AWP " : ""}${str(d.code)}`), valueText(d, true),
        ratio(d.neg_min) !== undefined ? `${times(ratio(d.neg_min))}–${times(ratio(d.neg_max))}` : "—", times(ratio(d.cash_median)), times(ratio(d.gross_median)), String(num(d[state.plan ? `${planField[state.plan]}_publishers` : "neg_publishers"]) ?? "—")]), [0, 3, 4, 5, 6, 7]);
  const est = obj(body.estimated_cost);
  const costLine = cost && Object.keys(est).length ? insight([
    `Drug cost-to-charge, <b>${count(num(est.hospitals) ?? 0)}</b> hospitals: median <b>${(num(est.drug_ccr_median) ?? 0).toFixed(3)}</b> (${(num(est.drug_ccr_min) ?? 0).toFixed(3)}–${(num(est.drug_ccr_max) ?? 0).toFixed(3)})`,
    `Median estimate below the limit for <b>${count(num(est.drugs_below_1) ?? 0)}</b> of ${count(num(est.drugs) ?? 0)} drugs`,
  ]) : "";
  const mixed = cost && (state.county || state.plan) ? muted("Cost estimates cover the region and all plans.")
    : state.county && state.plan ? muted("County medians include all plans. Open a drug for prices by plan.") : "";
  const label = cost ? "Estimated cost vs. Medicare" : "Part B drug prices vs. Medicare";
  const fileOptions: Option[] = namedFiles(files).map(({ file, label }) => [str(file.file), label] as Option).sort(([, p], [, q]) => p.localeCompare(q));
  const drugOptions: Option[] = drugs.map((d) => [str(d.code), `${drugName(d)} (${str(d.code)})`]);
  const example = shown.find(d => valueOf(d) !== undefined);
  const reading = state.county && !cost && county ? countyChecks(body, state.county, matches, state)
    : example && !cost ? `<p>For ${html(drugName(example))} (${html(str(example.code))}), the ${state.plan ? planTip[state.plan].toLowerCase() : "negotiated"} median is <strong>${times(valueOf(example))}</strong> Medicare’s limit for the same billing unit${publishersOf(example) !== undefined ? ` across ${publishersOf(example)} publisher names` : ""}.</p>` : "";
  const ordering = !state.order ? "Ordered by 2024 Medicare Part B spending" : "";
  return {
    status: 200, title: cost ? "Estimated hospital drug cost" : state.county ? `${title} · ${countyFull(state.county)}` : title,
    content: `<div class="rr-view pricing-view"><h1 class="drug-title">${cost ? "Estimated hospital drug cost" : "Hospital drug prices"}</h1>
      <p class="drug-intro">Compare amounts from Delaware Valley hospital filings with Medicare’s Part B payment limit for the same billing unit. Open a drug to see its billing code and the hospitals with reported prices. A filing cannot tell you what you would pay.</p>
      ${filterRow(state, drugOptions, fileOptions, drugOrders)}
      <details class="drug-methods"><summary>Regional coverage and trends${state.county || state.plan || cost ? " for all plans" : ""}</summary>${overviewBand(body)}${costLine}</details>
      ${section(label, html(scope), `${resultCount(state, sorted.length, matches.length, ordering)}${mixed}${reading}${searchMatches(matches, state)}${searchComparison(state, ledger + dataTable, shown.length, matches.length) || muted(state.q ? "Try a different drug name, billing code or use." : "No drug has an amount for this selection.")}${exportsFor("/drug-prices")}${drugNotes(state)}`, "drugs")}</div>`,
  };
}

// ---- D2: one drug across hospital files (the drug row with its files)

function drugHead(drug: Row, now: Date): string {
  const system = str(drug.system);
  const limits = list(drug.limits_by_quarter);
  // The headline is the limit in force today. A published later quarter is named beside it; a code that lost its
  // limit shows its last one, dated.
  const today = quarterOf(now);
  const priced = limits.filter((q) => num(q.payment_limit) !== undefined);
  const started = priced.filter((q) => str(q.quarter) <= today).at(-1);
  const latest = started ?? priced[0] ?? obj(drug.latest_limit);
  const next = priced.find((q) => str(q.quarter) > today && q !== latest);
  const quarters = limits.map((q) => str(q.quarter)).filter(Boolean);
  // CPT codes carry no effective quarters in the public files: a quarter with a limit is a quarter in effect.
  const listed = strings(drug.in_effect_quarters);
  const inEffect = new Set(listed.length ? listed : priced.map((q) => str(q.quarter)));
  const rbcs = obj(drug.rbcs);
  // CPT descriptors belong to the AMA and are never shown, whatever a row carries.
  const descriptor = system === "CPT" ? "Not published: AMA licence" : str(drug.descriptor);
  const category = str(rbcs.category) ? `${str(rbcs.category)}${str(rbcs.id) ? ` (${str(rbcs.id)})` : ""}` : "";
  // A quarter in effect with no Part B limit is an open square (design section 8).
  const strip = quarters.length ? quarterStrip(limits.filter((q) => str(q.quarter)).map((q) => ({ key: str(q.quarter), label: quarterName(str(q.quarter)), inEffect: inEffect.has(str(q.quarter)), noLimit: num(q.payment_limit) === undefined })),
    `${drugName(drug)} ${str(drug.code)}: quarters in effect, ${quarterName(quarters[0]!)}–${quarterName(quarters.at(-1)!)}`) : "";
  const inEffectCell = `<div><dt>In effect</dt><dd>${strip}${descriptor ? `<span>${html(descriptor)}</span>` : ""}${category ? `<span>${html(category)}</span>` : ""}</dd></div>`;
  const payment = num(latest.payment_limit);
  const unit = dosage(latest.dosage);
  const awp = str(latest.limit_basis) === "awp" || drug.awp === true;
  const series = limits.map((q) => num(q.payment_limit) ?? null);
  const first = series.find((v) => v !== null);
  const firstKey = quarters[series.findIndex((v) => v !== null)] ?? "";
  // The quarter in force today, or the newest published one before it.
  const current = quarters.filter((q) => q <= today).at(-1) ?? quarters[0];
  const noLimitNow = Boolean(started && current && str(started.quarter) !== current);
  const upTo = quarters.indexOf(str(latest.quarter));
  const limitCell = payment !== undefined
    ? `<div><dt>${noLimitNow ? "Last Medicare limit" : "Medicare limit"}${unit ? ` per ${html(unit)}` : ""}</dt><dd><span class="band-figure"><strong>${usd(payment)}</strong>${sparkline(upTo < 0 ? series : series.slice(0, upTo + 1), `Part B payment limit per ${unit || "billing unit"} by quarter`)}</span>${(() => { const c = changeFrom(payment, first, quarterName(firstKey)); return c ? `<span class="band-change">${html(c)}</span>` : ""; })()}<span>${awp ? "AWP-based limit" : latest.limit_basis === "asp" ? "ASP + 6%" : "Payment basis unavailable"}, ${noLimitNow ? `last limit, ${html(quarterName(str(latest.quarter)))}. No limit now` : started ? `in force since ${html(quarterName(str(latest.quarter)))}` : `from ${html(quarterName(str(latest.quarter)))}`}</span>${next ? `<span>${usd(num(next.payment_limit)!)} from ${html(quarterName(str(next.quarter)))}</span>` : ""}</dd></div>`
    : `<div><dt>Medicare limit</dt><dd><span>No Part B limit this quarter</span></dd></div>`;
  // The coinsurance of the quarter the headline limit belongs to, so the two figures agree.
  const co = list(drug.coinsurance_by_quarter).find((q) => str(q.quarter) === str(latest.quarter)) ?? obj(drug.coinsurance);
  const perUnit = num(co.per_unit), pct = num(co.pct), deductible = num(co.deductible);
  const coUnit = dosage(co.dosage) || unit;
  const coCell = perUnit !== undefined
    ? `<div><dt>Medicare coinsurance</dt><dd><span class="band-figure"><strong>${usd(perUnit)}</strong></span><span>per ${html(coUnit || "billing unit")}${pct !== undefined ? `, ${Math.round(pct * 10) / 10}% of the limit` : ""}${co.deductible_applies === false ? "; the deductible does not apply" : deductible !== undefined ? ` after the $${count(deductible)} deductible` : ""}${str(co.quarter) && str(co.quarter) !== current ? `, ${html(quarterName(str(co.quarter)))}` : ""}</span></dd></div>`
    : "";
  return `<dl class="figure-band code-columns">${inEffectCell}${limitCell}${coCell}</dl>`;
}

/** Identical ratios can come from different hospitals. Give each file a
 * destination, with a distinguishing identifier for repeated names. */
function namedFiles(files: Row[]) {
  const title = (f: Row) => str(f.display_name) || str(f.name) || str(f.file);
  const names = new Map<string, number>();
  for (const f of files) names.set(title(f), (names.get(title(f)) ?? 0) + 1);
  return files.map(file => {
    const name = title(file);
    const suffix = str(file.ccn) ? "CCN " + str(file.ccn) : str(file.file);
    const closed = str(file.closed);
    return { file, label: (names.get(name) === 1 ? name : `${name} · ${suffix}`) + (closed ? ` (${closed.toLowerCase()})` : "") };
  });
}

const status340b: Record<string, string> = {
  participating: "participating", ended: "registration ended", future: "registration not yet started",
  none: "no registration", outside_region: "CCN outside the nine counties", unmapped: "not mapped",
};

function priceRollupTable(rows: RatioRow[], state: State, name: string, about?: (row: RatioRow) => { quarter: string; unit: string } | undefined) {
  const kinds = state.amounts === "cost" ? ["cost"] as const : [
    ...(state.plan ? [planMark[state.plan]] : ["other", "medicare", "medicaid"] as const), "cash", "gross", "cost",
  ] as const;
  const headings: Partial<Record<RatioMark, string>> = {
    other: "Commercial and other", medicare: "Medicare plans", medicaid: "Medicaid plans", cash: "Cash", gross: "Gross charge", cost: "Estimated cost",
  };
  const withCode = rows.some(row => row.code);
  const rowHeader = withCode ? 1 : 0;
  return table("Same data as a table", [...(withCode ? ["Code"] : []), name, ...kinds.map(kind => `${headings[kind]} median`), ...(about ? ["Medicare limit used", "Unit"] : [])], rows.map(row => [
    ...(withCode ? [html(row.code ?? "")] : []), row.href ? a(row.href, row.label) : html(row.label), ...kinds.map(kind => times(row.marks.find(mark => mark.kind === kind)?.value)),
    ...(about ? [html(about(row)?.quarter ?? "—"), html(about(row)?.unit ?? "—")] : []),
  ]), kinds.map((_, index) => index + rowHeader + 1), rowHeader);
}

/** What the unit test found for a file: does it price one billing unit, or can we not tell? */
function unitReading(f: Row): string {
  const convention = str(obj(f.convention).decision) || str(f.convention);
  const byHand = str(obj(obj(f.convention).manual_check).verdict) || str(f.manual_verdict);
  if (convention === "stated") return "Confirmed: the stated quantity";
  if (convention === "per_unit") return "Confirmed: one billing unit";
  if (convention === "mixed") return "Mixed";
  if (byHand && byHand !== "not_confirmed") return `Checked by hand: ${words(byHand)}`;
  return "Not confirmed";
}

/** One row per posted price list: hospitals of one system often publish the same list, and it is one source. */
function byPriceList(files: { file: Row; label: string }[]) {
  const groups = new Map<string, { file: Row; label: string }[]>();
  for (const entry of files) {
    const key = str(entry.file.price_list) || str(entry.file.file);
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  return [...groups.values()];
}

const leftOut: Record<string, string> = {
  unit_not_independently_supported: "unit not confirmed", file_rule_excludes_all: "outside the range under the file’s own unit rule",
  several_in_band: "more than one possible quantity", none_in_band: "outside the screening range",
  bundled_amount_not_per_unit: "price for a whole case or day", no_payment_limit_in_quarter: "no Medicare limit that quarter",
  payment_limit_not_numeric: "no Medicare limit that quarter", ndc_names_other_code: "package belongs to another code", ndc_other_product: "package belongs to another product",
};

/** How many listed amounts became a ratio, and why the rest did not. */
function keptAndLeftOut(amounts: Row): string {
  const compared = num(amounts.compared) ?? 0;
  const reasons = new Map<string, number>();
  for (const [key, value] of Object.entries(amounts)) {
    if (key === "compared" || !num(value)) continue;
    const label = leftOut[key] ?? words(key);
    reasons.set(label, (reasons.get(label) ?? 0) + num(value)!);
  }
  const dropped = [...reasons.values()].reduce((sum, n) => sum + n, 0);
  if (!compared && !dropped) return "";
  const rows = [...reasons].sort(([, p], [, q]) => q - p).map(([label, n]) => `<dt>${html(label[0]!.toUpperCase() + label.slice(1))}</dt><dd>${count(n)}</dd>`).join("");
  return `<details class="price-notes"><summary>${count(compared)} of ${count(compared + dropped)} listed amounts compared</summary>${rows ? `<p class="muted">Left out</p><dl class="drug-left-out">${rows}</dl>` : ""}</details>`;
}

function drugPage(body: Row, state: State, now: Date): Result {
  const drug = obj(body.drug);
  const code = str(drug.code) || state.drug!;
  const name = drugName(drug);
  const everyFile = list(body.files);
  const all = everyFile.filter((f) => f.in_region !== false);
  const outside = everyFile.filter((f) => f.in_region === false);
  const files = state.county ? all.filter((f) => inCounty(f, state.county)) : all;
  const named = namedFiles(files);
  const details = new Map<string, { quarter: string; unit: string }>();
  // Shared ratio rows establish neither identical cost reports nor the same unit evidence.
  const lists = state.amounts === "cost" ? named.map(entry => [entry]) : byPriceList(named);
  const rows = lists.map((group) => {
    const f = group[0]!.file, label = group.map((entry) => entry.label).join(", ");
    const quarter = str(f.limit_quarter) ? `${quarterName(str(f.limit_quarter))}${str(f.updated) ? "" : " (file undated)"}` : "—";
    const unit = [...new Set(group.map(entry => unitReading(entry.file)))].join(" / ");
    const periods = [...new Set(group.map(entry => str(entry.file.limit_quarter)))];
    details.set(label, { quarter: periods.length > 1 ? "Varies by filing" : quarter, unit });
    const tip = [label, [...new Set(group.map(entry => str(entry.file.publisher)))].join(", "), group.length > 1 ? "Matching extracted price lists" : "",
      periods.length > 1 ? "Medicare limit varies by filing" : quarter === "—" ? "" : `Medicare limit of ${quarter}`, `Unit: ${unit}`,
      `340B: ${status340b[str(f.program_340b)] ?? "not mapped"}`].filter(Boolean).join("\n");
    const costs = new Set(group.map(entry => ratio(entry.file.estimated_cost_ratio)));
    return rollupRow(obj(f.kinds), costs.size === 1 ? ratio(f.estimated_cost_ratio) : undefined, state, { label, href: link(state, { drug: code, file: str(f.file) }), tip });
  });
  const sorted = state.order === "name" ? [...rows].sort((p, q) => p.label.localeCompare(q.label))
    : state.order === "spread" ? ordered(rows, (r) => r.spreadValue, -1) : ordered(rows, (r) => r.sortValue, 1);
  const cost = state.amounts === "cost";
  const valueHead = cost ? "Estimated cost" : planHead[state.plan || "other"];
  const awp = drug.awp === true || str(obj(drug.latest_limit).limit_basis) === "awp";
  const ledger = ratioLedger([{ rows: sorted.map((r) => ({ ...r, awp })) }], {
    name: `${name} at each hospital against Medicare's payment limit`, valueHead, legend: legendFor(state),
    rangeNote: !cost && !state.plan ? "Negotiated range, all plans" : undefined,
    axisName: cost ? "Estimated cost ÷ Medicare limit" : undefined,
    caption: priceMethods(cost
      ? `${html(caution.estimate)} Gross charge × the hospital's drug cost-to-charge ratio, ÷ the limit; hospitals without a mapped cost report have no tick. ${html(caution.ccr)}`
      : `${count(lists.length)} hospital price ${lists.length === 1 ? "list has" : "lists have"} ${html(name)} within the screening range. Each mark is the median of its payer lines' medians. Each list is compared with the limit of its own date. ${html(caution.separate)}`, awp, Boolean(obj(drug.coinsurance).per_unit)),
  });
  const regional = obj(drug.regional), neg = obj(regional.negotiated);
  const inFiles = obj(drug.in_price_files);
  // A generation without the regional rollup still counts the publishers of the files listed here.
  const listed = new Set(all.filter((f) => Object.hasOwn(obj(f.kinds), "negotiated")).map((f) => str(f.publisher) || str(f.file))).size;
  const publishers = num(neg.publishers) ?? (listed || undefined);
  // Fewer than three publishers: the count stands alone, with no median claim (D135).
  const few = publishers === undefined || publishers < minimumPublishers;
  const ndcs = list(drug.ndcs).map((n) => {
    const qty = str(n.pkg_qty), size = str(n.pkg_size), units = str(n.bill_units_pkg);
    const label = ndcLabel(str(n.ndc));
    return `<b>${Number(n.files) > 0 ? a(codeUrl("NDC", str(n.ndc)), label) : html(label)}</b> ${html([qty && size ? `${qty} × ${size}` : "", units ? `${units} billing units` : "", num(n.files) !== undefined ? `${count(num(n.files)!)} ${num(n.files) === 1 ? "file" : "files"}` : ""].filter(Boolean).join(", "))}`;
  });
  const line = insight([
    num(inFiles.files) !== undefined ? `Heading code ${html(code)} appears in <b>${count(num(inFiles.files)!)}</b> inventory files with <b>${count(num(inFiles.rows) ?? 0)}</b> code mentions` : "",
    state.county ? a(link(state, { q: code, amounts: "", plan: "" }), `See the ${countyFull(state.county)} median and counting rules`) : few ? (publishers === undefined ? `No insurer price: no hospital file lists a comparable negotiated rate` : `Negotiated rate from ${count(publishers)} ${publishers === 1 ? "publisher name" : "publisher names"}: fewer than ${minimumPublishers}, so no median`)
      : ratio(neg.median_ratio) !== undefined ? `Negotiated median <b>${times(ratio(neg.median_ratio))}</b>${publishers !== undefined ? ` across ${count(publishers)} publisher names` : ""}` : "",
  ]);
  const homeOnly = state.county ? named.filter(({ file }) => strings(file.counties).length && !strings(file.counties).includes(state.county!)) : [];
  const provenance = table("Check each filing and publisher", ["Filing", "Publisher name", "Reporting number", "Filing counties", "Home county", "Updated", "Extracted list"], named.map(({ file, label }) => [
    a(link(state, { drug: code, file: str(file.file) }), label), html(str(file.publisher)), html(str(file.ccn) || "—"),
    html(strings(file.counties).map(countyFull).join(", ") || "Unknown"), str(file.county_fips) ? html(countyFull(str(file.county_fips))) : "Unknown", html(str(file.updated) || "Undated"),
    html(str(file.price_list) || "Unknown"),
  ]), [], 0);
  const crossCounty = homeOnly.length ? `<p>Included only through the reporting provider’s home county · ${homeOnly.map(({ file, label }) => a(link(state, { drug: code, file: str(file.file) }), label + " (" + strings(file.counties).map(countyFull).join(", ") + ")")).join(", ")}</p>` : "";
  const confirmed = files.filter((f) => unitReading(f).startsWith("Confirmed")).length;
  const units = files.length ? insight([`Unit confirmed in <b>${count(confirmed)}</b> of ${count(files.length)} files`]) : "";
  const related = outside.filter(f => !state.county || strings(f.counties).includes(state.county));
  const nearby = related.length ? `<p class="muted">Outside the nine counties, in no figure above: ${namedFiles(related).map(({ file, label }) => a(link(state, { drug: code, file: str(file.file) }), label) + (str(file.outside_county) ? ` (${html(str(file.outside_county))}, outside the region)` : "")).join(", ")}</p>` : "";
  const listedIn = num(obj(drug.in_price_files).files) ?? 0;
  const none = listedIn ? `${html(name)} is listed in ${count(listedIn)} price ${listedIn === 1 ? "file" : "files"}, but no amount could be compared with a Medicare limit.` : `No comparable amount is available for ${html(name)}.`;
  const packages = ndcs.length ? `<details class="price-notes"><summary>Drug packages (${ndcs.length})</summary><p>Counts cover package code mentions anywhere in the inventory. A package link does not establish which product supplied a particular price.</p>${insight(ndcs)}</details>` : "";
  const scope = `${count(files.length)} hospital ${files.length === 1 ? "file" : "files"}${lists.length < files.length ? `, ${count(lists.length)} different price lists` : ""}${state.county ? ` in ${html(countyFull(state.county))}` : ""}`;
  const fileOptions: Option[] = named.map(({ file, label }) => [str(file.file), label] as Option).sort(([, p], [, q]) => p.localeCompare(q));
  const system = str(drug.system);
  const ingredient = str(drug.generic) || usesByCode.get(code)?.[0]?.ingredient || "";
  const nameDetail = ingredient.toLowerCase() !== name.toLowerCase() && ingredient ? `<p class="drug-intro">${html(ingredient)}</p>` : "";
  return {
    status: 200, title: `${name} ${code} · ${title}`,
    content: `<div class="rr-view pricing-view"><p class="record-kind">${a(link(state, {}), "All drugs")}</p>
      <h1 class="drug-title">${html(name)} <span>${awp ? "AWP " : ""}${html(code)}</span></h1>
      ${nameDetail}<ul class="drug-links">${system ? `<li>${a(codeUrl(system, code), `About ${system} ${code}`)}</li>` : ""}${files.length ? `<li>${a("#hospitals", "See hospital prices")}</li>` : ""}</ul>
      ${drugHead(drug, now)}${line}<p>The comparison can include a matching package or a successor billing code. A mention alone may lack a comparable amount. A billing code can cover more than one brand.</p>${units}${keptAndLeftOut(obj(drug.amounts))}${labelUses(code)}${packages}
      ${filterRow(state, [[code, `${name} (${code})`]], fileOptions, fileOrders)}
      ${section("At each hospital", scope, `${sorted.length ? `<p class="drug-intro">Open a hospital file to see its payer lines. A filing may cover more than one location. ${cost ? "Cost estimates use each filing’s own cost report." : "Matching extracted lists share a row. Publisher names count separately in the median."}</p>` : ""}${crossCounty}${provenance}${ledger || muted(state.county ? `No hospital file in ${html(countyFull(state.county))} has a comparable price for ${html(name)}.` : none)}${nearby}${priceRollupTable(sorted, state, "Hospital file", (row) => details.get(row.label))}${exportsFor(`/drug-prices/${code}`)}${drugNotes(state, str(obj(drug.latest_limit).quarter))}`, "hospitals")}</div>`,
  };
}

// ---- D3: one hospital file across drugs (the price-file row)

function filePage(body: Row, state: State): Result {
  const name = str(body.display_name) || str(body.name) || str(body.file);
  const file = str(body.file) || state.file!;
  const drugs = list(body.drugs);
  const matches = drugSearch(drugs, state.q);
  const rows = matches.map((d) => {
    const code = rowCode(d);
    return rollupRow(obj(d.kinds), ratio(d.estimated_cost_ratio), state, {
      label: drugName(d), href: link(state, { drug: code, file }), rank: num(d.rank), code, awp: d.awp === true, tip: `${drugName(d)} ${code}` });
  });
  const sorted = state.order === "median" ? ordered(rows, (r) => r.sortValue, 1) : state.order === "spread" ? ordered(rows, (r) => r.spreadValue, -1)
    : state.order === "name" ? [...rows].sort((p, q) => p.label.localeCompare(q.label)) : rows;
  const shown = sorted.slice(0, firstRows);
  const matchByCode = new Map(matches.map(row => [rowCode(row), row]));
  const directory = (state.all ? sorted : shown).map(row => matchByCode.get(row.code!)!);
  const cost = state.amounts === "cost";
  const awpShown = shown.some((row) => row.awp);
  const ledger = ratioLedger([{ rows: shown }], {
    name: `${name}: each drug against Medicare's payment limit`, valueHead: cost ? "Estimated cost" : planHead[state.plan || "other"],
    legend: legendFor(state), rangeNote: !cost && !state.plan ? "Negotiated range, all plans" : undefined,
    axisName: cost ? "Estimated cost ÷ Medicare limit" : undefined,
    caption: priceMethods(cost ? `${html(caution.estimate)} Gross charge × this hospital's drug cost-to-charge ratio, ÷ the limit. ${html(caution.ccr)}` : `${html(caution.ratio)} ${html(caution.separate)}`, awpShown && !cost),
  });
  // Ledger lines: the file, how its amounts were read, its hospital's cost report and quality, then estimated cost and 340B.
  const convention = obj(body.convention);
  const ccr = obj(body.drug_ccr);
  const quality = obj(body.quality), adm = obj(quality.op_35_adm);
  const est = obj(body.estimated_cost);
  const p340 = obj(body.program_340b);
  const ccn = str(body.ccn);
  const statusKey = str(p340.status) || "unmapped";
  const subject = str(p340.entity_id);
  const p340Href = statusKey === "participating" || statusKey === "ended" || statusKey === "future"
    ? `${base}?view=340b${subject ? `&subject=${encodeURIComponent(subject).replaceAll("%3A", ":")}` : str(body.county_fips) ? `&county=${str(body.county_fips)}` : ""}`
    : `${base}?view=340b${Object.hasOwn(countyNames, str(body.county_fips)) ? `&county=${str(body.county_fips)}` : ""}`;
  const dsh = num(p340.dsh_pct);
  const compared = str(adm.compared_to_national);
  const fy = /^(\d{4})/.exec(str(ccr.fiscal_year_end))?.[1];
  const head = insight([
    html([str(body.publisher), str(body.updated) ? `file dated ${str(body.updated)}` : ""].filter(Boolean).join(", ")),
    str(convention.decision) ? `Unit: <b>${html(unitReading(body))}</b>${num(convention.drugs_tested) ? ` (${count(num(convention.drugs_tested)!)} drugs tested)` : num(obj(convention.manual_check).drugs_listed) ? ` (checked by hand, ${count(num(obj(convention.manual_check).drugs_with_clear_reading) ?? 0)} of ${count(num(obj(convention.manual_check).drugs_listed)!)} drugs with a clear reading)` : ""}` : "",
    str(body.limit_quarter) ? `Compared with the Medicare limit of ${html(quarterName(str(body.limit_quarter)))}${str(body.updated) ? "" : " (file undated)"}` : "",
    ccn ? `CCN ${html(ccn)}` : "",
    num(ccr.value) !== undefined ? `Drug cost-to-charge <b>${num(ccr.value)!.toFixed(3)}</b>${fy ? ` (FY ${fy})` : ""}` : "",
    num(quality.stars) !== undefined ? `<b>${num(quality.stars)}</b> of 5 stars` : "",
    num(adm.rate_per_100) !== undefined ? `Chemotherapy admissions <b>${num(adm.rate_per_100)}</b> per 100${compared ? ` (${html(words(compared))}${num(adm.national_rate_per_100) !== undefined ? `; national ${num(adm.national_rate_per_100)}` : ""})` : ""}` : "",
  ]);
  const estLine = Object.keys(est).length && num(est.drugs) !== undefined
    ? `Estimated cost below the limit for <b>${count(num(est.drugs_below_1) ?? 0)}</b> of ${count(num(est.drugs)!)} drugs, median <b>${times(ratio(est.median))}</b>.`
    : html(str(body.estimated_cost_reason) ? `No estimated cost: ${str(body.estimated_cost_reason)}` : "No cost report mapped");
  const shared = obj(body.shared_drugs);
  const second = insight([
    estLine,
    num(shared.listed) !== undefined ? `Commercial and other plans: <b>${count(num(shared.listed)!)}</b> drugs listed here, <b>${count(num(shared.with_three_publishers) ?? 0)}</b> also listed by at least ${minimumPublishers} publisher names` : "",
    `340B: ${statusKey === "outside_region" ? status340b[statusKey] : a(p340Href, status340b[statusKey] ?? "not mapped")}${dsh !== undefined ? ` (DSH ${dsh.toFixed(2)}%)` : ""}`,
  ]);
  const drugOptions: Option[] = drugs.map((d) => [rowCode(d), `${drugName(d)} (${rowCode(d)})`]);
  return {
    status: 200, title: `${name} · ${title}`,
    content: `<div class="rr-view pricing-view"><p class="record-kind">${a(link(state, {}), "All drugs")}</p>
      <h1>${html(name)}</h1>${str(body.closed) || str(body.filed_as) ? insight([html(str(body.closed)), str(body.filed_as) ? `Filed as ${html(str(body.filed_as))}` : ""]) : ""}<p class="drug-intro">These comparisons come from one hospital price filing. A filing may cover more than one location.</p>
      <ul class="drug-links"><li>${a(`${base}?view=prices&file=${file}`, "Price file")}</li>${ccn && statusKey !== "outside_region" ? `<li>${a(`${base}?view=hospital&id=facility:${ccn}`, "Hospital profile")}</li>` : ""}</ul>
      ${str(body.outside_county) ? insight([`<b>${html(str(body.outside_county))}</b>, outside the nine counties`]) : ""}${second}<details class="price-notes"><summary>File, cost report and quality</summary>${head}</details>
      ${filterRow(state, drugOptions, [[file, name]], drugOrders)}
      ${section("Drugs at this hospital", "", `${resultCount(state, sorted.length, directory.length, "")}${searchMatches(directory, state)}${searchComparison(state, ledger + priceRollupTable(shown, state, "Drug"), shown.length, directory.length) || muted(state.q ? "Try a different drug name, billing code or use." : "This file lists no drug in band.")}${exportsFor(`/drug-prices?file=${file}`)}${drugNotes(state)}`, "drugs")}</div>`,
  };
}

// ---- D4: payer lines for one drug at one hospital file (head row plus at most 500 lines)

const lineGroups = [
  ["charge", "Charge and cash"], ["commercial_other", "Commercial and other plans"], ["medicare", "Medicare plans"],
  ["medicaid", "Medicaid plans"], ["unknown", "Plan type not stated"], ["self_pay_supplemental", "Self-pay, Medigap and military, VA and other federal programs, outside the pooled median"],
] as const;
const groupPlan: Record<string, Plan> = { commercial_other: "other", medicare: "medicare", medicaid: "medicaid" };

/** D148: the insurer behind a filed payer and plan name, from the payer map; "c" is a recorded "cannot tell", never a guess. */
const insurerNames = payerInsurers.names as unknown as Record<string, [string, "i" | "g" | "c"]>;
export function insurerOf(payer: string, plan: string): { name: string; kind: "i" | "g" | "c" } | undefined {
  const v = insurerNames[payer + "\u001f" + plan];
  return v ? { name: v[0], kind: v[1] } : undefined;
}
const insurerCell = (i: ReturnType<typeof insurerOf>) => !i ? "Not a payer" : i.kind === "i" ? i.name : i.kind === "g" ? `Not one insurer: ${i.name}` : "Cannot tell";

/** Ordinary words of up to four letters that filers print in capitals; every other short capital word is taken for an acronym. */
const shortWords = new Set("ADV ALL AND BEST BLUE CARE CITY CO CORE EAST FEE FOR FREE FULL GOLD HOME KEY LAKE LIFE LINE MED NEW NON NOT OF ONE OPEN OUT PLAN PLUS PRO REG SAFE SELF STAR STAT THE TRUE WELL WEST WORK".split(" "));
/** A filed name in capitals reads in sentence case; acronyms stay capitals, and an opened bracket is closed. */
function tidy(text: string) {
  const t = text.replace(siteCodes, " ").replace(/\s+/g, " ").replace(/\(\s*\)/g, "").replace(/\b(\S.{1,40}?)( \1\b)+/gi, "$1")
    .replace(/\b(?:bcbs|ibc|ppo|hmo)\b/gi, (w) => w.toUpperCase()).replace(/^[\s·,;:)\-–/]+|[\s·,;:(\-–/]+$/g, "");
  const cased = t.replace(/[A-Za-z']+/g, (w) => w.length > 1 && w === w.toUpperCase() && (w.length > 4 || shortWords.has(w)) && !longCaps.has(w) ? w.charAt(0) + w.slice(1).toLowerCase() : w)
    .replace(/(?<=\S )(And|Of|For|The)\b/g, (w) => w.toLowerCase());
  const open = cased.split("(").length - cased.split(")").length;
  return open > 0 ? cased + ")".repeat(open) : open < 0 ? cased.replace(")", "") : cased;
}
/** Hospital site codes that Jefferson's files print inside plan names. */
const siteCodes = /\bJ[A-Z]{2}\d{1,3}(?:_(?:J[A-Z]{2}\d{1,3})?)*(?![A-Za-z0-9])/gi;
const longCaps = new Set(["TRICARE", "VACCN", "PEBTF", "CHAMPUS", "CHAMPVA", "DVHCC", "AARP"]);
/** Horizon files under several spellings of its own name. */
const horizonNames = /\bhorizon\s+(?:bcbs(?:nj)?|blue\s+cross(?:\s*(?:\/|and|&)?\s*blue\s+shield)?)(?:\s+of)?(?:\s+(?:nj|new\s+jersey))?\b/gi;
/** One pattern for a payer line: the insurer first, then the filed plan text only where it adds something. */
export function payerLabel(payer: string, plan: string, insurer: ReturnType<typeof insurerOf>) {
  const filed = [...new Set([payer, plan].filter(Boolean).map((t) => t.trim()))];
  const text = filed.length === 2 && filed[1]!.toLowerCase().includes(filed[0]!.toLowerCase()) ? [filed[1]!] : filed;
  if (insurer?.kind === "i") {
    const name = new RegExp(insurer.name.replace(/[^A-Za-z0-9]/g, "").split("").join("\\s*"), "ig");
    const rest = tidy(text.join(" ").replace(name, " ").replace(horizonNames, " ").replace(/\b(?:commercial|comm)\b/gi, " ").replace(/\b(?:all\s+)?plan\s+types?\b|\bplans?\b/gi, " "));
    return rest && rest.toLowerCase() !== "medicare" && rest.toLowerCase() !== "commercial" ? `${insurer.name} · ${rest}` : insurer.name;
  }
  const own = [...new Set(text.map(tidy).filter(Boolean))].join(" · ");
  return insurer?.kind === "g" && !own ? insurer.name : own || "Unnamed payer";
}

function linesPage(body: Row, state: State): Result {
  const drugCode = str(body.drug) || state.drug!;
  const file = str(body.file) || state.file!;
  const drug = drugName(body) || drugCode;
  const hospital = str(body.display_name) || str(body.name) || file;
  const limit = obj(body.latest_limit);
  const awp = (str(obj(body.limit_used).limit_basis) || str(limit.limit_basis)) === "awp";
  const all = list(body.lines);
  const kinds = obj(body.kinds);
  // The pooled rollup repeats eligible lines, including those with no stated plan type.
  const total = Object.entries(kinds).filter(([kind]) => kind !== "negotiated").reduce((sum, [, v]) => sum + (num(obj(v).lines) ?? 0), 0);
  const cells = new Map<RatioRow, string>(), filedOf = new Map<RatioRow, string>();
  const groups = lineGroups.map(([key, label]) => {
    const members = all.filter((l) => key === "charge" ? l.kind === "cash" || l.kind === "gross" : l.kind === "negotiated" && l.plan_group === key);
    if (state.plan && key !== "charge" && groupPlan[key] !== state.plan) return { key, label, rows: [] as RatioRow[] };
    const byInsurer = (l: Row) => insurerOf(str(l.payer), str(l.plan))?.name ?? "\uffff";
    const rows = (state.order === "median" ? ordered(members, (l) => ratio(l.median_ratio), 1)
      : [...members].sort((p, q) => byInsurer(p).localeCompare(byInsurer(q)) || str(p.payer).localeCompare(str(q.payer)))).map((l): RatioRow => {
      const payer = str(l.payer), plan = str(l.plan);
      const insurer = insurerOf(payer, plan);
      // Self-pay, Medigap, military, VA and other federal program lines are outside the pooled comparison.
      const kind: RatioMark = l.kind === "cash" ? "cash" : l.kind === "gross" ? "gross" : key === "self_pay_supplemental" ? "apart" : key === "unknown" ? "unknown" : planMark[groupPlan[key] as Exclude<Plan, "">] ?? "negotiated";
      const filed = payer && plan && plan.toLowerCase() !== payer.toLowerCase() ? `${payer} (${plan})` : payer || plan || "Unnamed payer";
      // The insurer leads, so lines group by insurer; the exact filed text stays in the table fold.
      const rowLabel = l.kind === "cash" ? "Cash price" : l.kind === "gross" ? "Gross charge" : payerLabel(payer, plan, insurer);
      const m = ratio(l.median_ratio), low = ratio(l.min_ratio), high = ratio(l.max_ratio), amounts = num(l.amounts);
      const built: RatioRow = { label: rowLabel, marks: m !== undefined ? [{ kind, value: m }] : [], value: times(m), count: amounts, awp,
        ...(low !== undefined && high !== undefined && high > low ? { range: [low, high] as [number, number] } : {}),
        tip: `${rowLabel}\n${times(m)} of the Medicare limit per billing unit${low !== undefined && high !== undefined && high > low ? ` (${times(low)}–${times(high)})` : ""}${amounts !== undefined ? `\n${count(amounts)} ${amounts === 1 ? "amount" : "amounts"}` : ""}${str(l.plan_type) ? `\nPlan type: ${words(str(l.plan_type))}` : ""}` };
      cells.set(built, l.kind === "negotiated" ? insurerCell(insurer) : "—");
      filedOf.set(built, l.kind === "negotiated" ? filed : "—");
      return built;
    });
    return { key, label: `${label} (${count(rows.length)})`, rows };
  }).filter((g) => g.rows.length);
  const payment = num(limit.payment_limit);
  const more = body.truncated === true ? html(`First ${count(all.length)} of ${count(total)} lines`) : undefined;
  const aggregate = all.some(l => l.payer === "Aggregate of reported contracts");
  const rowDescription = aggregate
    ? "We have grouped rates for this file. One negotiated row can combine many contracts. The commercial and other group includes any plans with no stated type."
    : "Each negotiated row gives a payer and plan from the file.";
  const ledger = ratioLedger(groups, {
    name: `${drug} at ${hospital}: payer rates`, valueHead: "Median", wideLabels: true, more,
    legend: [...(state.plan ? [planMark[state.plan]] : ["other", "medicare", "medicaid"] as RatioMark[]), "cash", "gross",
      ...(groups.some((g) => g.key === "unknown") ? ["unknown"] as RatioMark[] : []),
      ...(groups.some((g) => g.key === "self_pay_supplemental") ? ["apart"] as RatioMark[] : [])], rangeNote: "Amounts the file lists for the line",
    caption: priceMethods(`${rowDescription} The bar spans the reported amounts. The mark shows the median. ${html(caution.ratio)}`, awp),
  });
  const visible = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const scope = `${state.plan ? count(visible) + " of " : ""}${count(total || all.length)} ${total === 1 ? "line" : "lines"}`;
  const unit = dosage(limit.dosage);
  const used = obj(body.limit_used), usedPayment = num(used.payment_limit);
  const comparator = usedPayment !== undefined
    ? `<div><dt>Medicare limit used</dt><dd>${usd(usedPayment)} per ${html(dosage(used.dosage) || "billing unit")}, ${html(quarterName(str(used.quarter)))}</dd></div>`
    : payment !== undefined ? `<div><dt>Latest Medicare limit</dt><dd>${usd(payment)} per ${html(unit || "billing unit")}${str(limit.quarter) ? ` (${html(quarterName(str(limit.quarter)))})` : ""}</dd></div>` : "";
  const date = str(body.updated);
  const publisher = str(body.publisher);
  const detail = `<dl class="drug-filing"><div><dt>Billing code</dt><dd>${html(drugCode)}</dd></div>${comparator}${publisher ? `<div><dt>Filing publisher</dt><dd>${html(publisher)}</dd></div>` : ""}${date ? `<div><dt>Filing updated</dt><dd><time datetime="${html(date)}">${html(date)}</time></dd></div>` : ""}</dl>`;
  const dataTable = table("Same data as a table", ["Price type", aggregate ? "Payer and plan or group" : "Payer and plan as filed", "Insurer", "Median", "Range", "Amounts"], groups.flatMap(group => group.rows.map(row => [
    html(lineGroups.find(([key]) => key === group.key)?.[1] ?? ""), html(filedOf.get(row) === "—" || !filedOf.get(row) ? row.label : filedOf.get(row)!), html(cells.get(row) ?? "—"), html(row.value ?? "—"), row.range ? `${times(row.range[0])}–${times(row.range[1])}` : "—",
    row.count !== undefined ? count(row.count) : "—",
  ])), [3, 4, 5]);
  const est = ratio(body.estimated_cost_ratio);
  const location = body.in_region === false ? `<p>The reporting hospital is in ${html(str(body.outside_county) || "a county outside the region")}. This filing is excluded from regional and county comparisons.</p>`
    : state.county && strings(body.counties).length && !strings(body.counties).includes(state.county) && body.county_fips === state.county
      ? `<p>Included through the reporting provider’s home county. Filing locations are in ${html(strings(body.counties).map(countyFull).join(", "))}.</p>` : "";
  const note = est !== undefined ? insight([`Estimated cost <b>${times(est)}</b> of the limit.`]) : "";
  return {
    status: 200, title: `${drug} at ${hospital} · ${title}`,
    content: `<div class="rr-view pricing-view"><ul class="drug-links drug-context"><li>${a(link(state, { drug: drugCode }), `All hospitals for ${drug}`)}</li><li>${a(link(state, { file }), `All drugs at ${hospital}`)}</li></ul>
      <h1>${html(drug)} at ${html(hospital)}</h1>${detail}${location}<p class="drug-intro">The filing can report several amounts for one payer and plan. Each row shows the median and range per billing unit relative to Medicare’s Part B limit. ${usedPayment === undefined ? "The limit used for the calculation is unavailable here. " : ""}A posted cash price or insurer rate cannot tell you what you owe.</p>
      <ul class="drug-links"><li>${a(`${base}?view=prices&file=${file}`, "Hospital price filing")}</li></ul>${note}
      ${filterRow(state, [[drugCode, `${drug} (${drugCode})`]], [[file, hospital]], lineOrders)}
      ${section("Payer lines", scope, `${ledger || muted("No payer line of this plan type.")}${dataTable}${exportsFor(`/drug-prices/${drugCode}/${file}`)}${drugNotes(state, str(used.quarter) || str(body.limit_quarter))}`, "lines")}</div>`,
  };
}

/** /discover/data?view=drug-prices[&drug=][&file=][&q=][&plan=][&amounts=][&county=][&order=][&rows=all] */
export async function drugPricesPage(db: CommonsDb, params: URLSearchParams, origin: string, now = new Date()): Promise<Result> {
  let state: State;
  try {
    state = readState(params);
  } catch (error) {
    if (!(error instanceof QueryError)) throw error;
    return clear(error.message);
  }
  if (state.drug && state.file && state.order !== "median") state.order = "";
  if (state.order === "spread" && ((state.county && !state.file && !state.drug) || (state.amounts && (state.file || state.drug)))) state.order = "";
  const answer = await readDrugPricePage(db, state.drug, state.file, origin);
  if (answer.status === 404) {
    return clear(state.drug && state.file ? "This hospital file lists no ratio for this drug." : state.drug ? "This code is not in the drug set." : "This price file has no drug ratios.", 404);
  }
  if (answer.status !== 200) return notLoaded();
  const body = answer.body;
  if (state.drug && state.file) return linesPage(body, state);
  if (state.drug) return drugPage(body, state, now);
  if (state.file) return filePage(body, state);
  return overviewPage(body, state);
}

// ---- D6: billing code lookup and source-linked definitions

const systemLabels: Option[] = Object.entries(codeSystems).map(([id, value]) => [id, value.name]);
const codeUrl = (system: string, code: string) => `${base}?${new URLSearchParams({ view: codesView, system, ...(code ? { code } : {}) })}`;
const systemName = (system: string) => codeSystems[system]?.name ?? system;
const codeNumber = (system: string, code: string) => system === "NDC" ? ndcLabel(code) : code;
const codeIdentifier = (system: string, code: string) => `${systemName(system)} ${codeNumber(system, code)}`;

function codeForm(system: string, code: string) {
  const choices: Option[] = [["NAME", "All code systems"], ...systemLabels];
  return `<form class="rr-form is-row code-search" role="search" aria-label="Find billing codes" action="${base}" method="get"><input type="hidden" name="view" value="${codesView}">
    <label><span>Code system</span><select name="system">${choices.map(([v, l]) => `<option value="${v}"${v === system ? " selected" : ""}>${l}</option>`).join("")}</select></label>
    <label><span>Name or code</span><input type="search" name="code" value="${html(code)}" maxlength="100" placeholder="e.g. chest X-ray, pneumonia, J9271" autocomplete="off" spellcheck="false"></label>
    <button class="button primary" type="submit">Find</button></form>`;
}

type CodeResult = { system: string; code: string; name: string; basis?: string; files?: number };
function codeResults(rows: CodeResult[]) {
  return `<ul class="code-list">${rows.map(({ system, code, name, basis, files }) =>
    `<li><a href="${html(codeUrl(system, code))}"><b>${html(name)}</b><span>${html(codeIdentifier(system, code))}${basis ? ` <span class="code-result-basis">· ${html(basis)}</span>` : ""}</span></a>
      ${files !== undefined ? `<small>${count(files)} ${files === 1 ? "file" : "files"}</small>` : ""}</li>`).join("")}</ul>`;
}

function codeResult(system: string, code: string, body: Row): CodeResult {
  const concept = codeConcept(system, code, body);
  // Where a group has several billable subclasses, show what distinguishes each.
  const severity = system === "APR-DRG" ? concept.facts.find(f => f.label === "Severity of illness")?.value : undefined;
  const tier = system === "HIPPS" ? concept.facts.find(f => f.label === "Other conditions")?.value : undefined;
  const nameDate = system === "NDC" ? concept.facts.find(f => f.label === "Name evidence")?.note : undefined;
  // D259: our own plain wording is named as ours wherever a code's label_source says so.
  const ours = body.label_source === "The Valley Desk" ? "plain meaning by The Valley Desk" : "";
  const basis = [severity || tier || (concept.titleBasis && [concept.titleBasis, nameDate].filter(Boolean).join(" · ")), ours]
    .filter((part, i, all) => part && !(i === 1 && all[0]?.includes(ours))).join(" · ") || undefined;
  return { system, code, name: concept.title, basis, files: num(body.files) };
}

async function knownCodeKeys(db: CommonsDb, candidates: string[][], onlyUnnamedPackages = false) {
  if (!candidates.length) return [];
  try {
    const statement = db.prepare(`SELECT c.system,c.code,json_extract(c.body,'$.files') files
      FROM code_meaning_release r CROSS JOIN json_each(?) i CROSS JOIN code_meanings c
      WHERE r.id=1 AND c.generation=r.generation AND c.system=json_extract(i.value,'$[0]') AND c.code=json_extract(i.value,'$[1]')
      ${onlyUnnamedPackages ? `AND c.system='NDC'
        AND coalesce(trim(json_extract(c.body,'$.fda_product.proprietaryname')),'')=''
        AND coalesce(trim(json_extract(c.body,'$.fda_product.nonproprietaryname')),'')=''
        AND NOT EXISTS(SELECT 1 FROM json_tree(c.body,'$.ingredients') j WHERE j.key='name' AND trim(j.atom)<>'')` : ""}
      ORDER BY CAST(i.key AS INTEGER)`);
    return (await statement.bind(JSON.stringify(candidates)).all<Row>()).results;
  } catch (error) {
    if (error instanceof Error && /no such table: (?:main\.)?code_meaning(?:_release|s)\b/i.test(error.message)) return [];
    throw error;
  }
}

async function recoveredPackageMatches(db: CommonsDb, system: string, query: string) {
  if (system !== "NAME" && system !== "NDC") return [];
  const matches = findNdcPackageNames(query, 40);
  return (await knownCodeKeys(db, matches.map(code => ["NDC", code]), true)).map(r => codeResult("NDC", str(r.code), r));
}

/** Confirm the reviewed concepts against active keys. APR severity variants
 * have separate catalogue entries even when they share the same base group. */
async function exampleMatches(db: CommonsDb, system: string, input: string): Promise<CodeResult[]> {
  const tokens = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const query = tokens(input).slice(0, 8);
  if (!query.length) return [];
  const candidates = Object.entries(codeExamples).flatMap(([key, entry]) => {
    const [sys, code] = key.split(":");
    if (system !== "NAME" && sys !== system) return [];
    const words = tokens(`${entry.title} ${entry.words ?? ""}`);
    if (!query.every(term => words.some(word => word.startsWith(term)))) return [];
    return sys === "APR-DRG" ? [1, 2, 3, 4].map(n => [sys, `${code}-${n}`]) : [[sys, code]];
  }).slice(0, 25);
  return (await knownCodeKeys(db, candidates)).map(r => codeResult(str(r.system), str(r.code), r));
}

const outcomes: Option[] = [["valid", "Valid"], ["local", "Local"], ["unlisted", "Unlisted"], ["unverifiable", "Unverified"],
  ["not_in_effect", "Not in effect"], ["malformed", "Invalid format"], ["ambiguous", "Ambiguous"]];

/** D176: a percentage valid only after saying how many occurrences could be checked at all (local and unverifiable ones could not). */
function checkable(values: Row) {
  const n = (key: string) => num(values[key]) ?? 0;
  const all = Object.values(values).reduce<number>((sum, v) => sum + (num(v) ?? 0), 0);
  const unchecked = n("local") + n("unverifiable");
  const checked = all - unchecked;
  if (!all || checked <= 0) return "";
  return `<p>${count(checked)} of ${count(all)} occurrences could be checked against a published list; ${count(n("valid"))} of them (${Math.round(100 * n("valid") / checked)}%) are valid. ${count(unchecked)} could not be checked: ${count(n("local"))} hospital-own codes and ${count(n("unverifiable"))} with no list to check.</p>`;
}

function outcomeBars(values: Row) {
  const shown = outcomes.filter(([key]) => typeof values[key] === "number" && Number(values[key]) > 0);
  const high = Math.max(1, ...shown.map(([key]) => Number(values[key])));
  return `<ul class="code-outcomes">${shown.map(([key, label]) => {
    const n = Number(values[key]);
    return `<li>${label}<i aria-hidden="true" style="--code-bar:${100 * n / high}%"></i><b>${count(n)}</b></li>`;
  }).join("")}</ul>`;
}

const originalAuditDate = new Date(`${originalCodeAudit.retrieved}T00:00:00Z`).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
const codeAuditPath = api + "/code-context?section=code-outcomes";

function codeIndex(body: Row, about: Row) {
  const totals = obj(body.totals);
  const bySystem = obj(about.counts_by_system);
  const systems = Object.entries(codeSystems).map(([id, item]) =>
    `<li><h3>${a(codeUrl(id, ""), item.name)}</h3><span class="code-system-definition">${html(item.fullName)}</span><p>${html(item.scope)}</p>${num(bySystem[id]) !== undefined ? `<small><b>${count(num(bySystem[id])!)}</b> codes in the index</small> ` : ""}<small>Example ${a(codeUrl(id, item.example), codeNumber(id, item.example))}</small></li>`).join("");
  const active = num(obj(about.counts).code_meanings) ?? num(totals.listed_codes);
  const audited = num(obj(body.inputs).files_read);
  const parts = Object.entries(bySystem).filter(([, n]) => num(n) !== undefined).sort(([, p], [, q]) => (num(q) ?? 0) - (num(p) ?? 0));
  const summary = active !== undefined ? `${count(active)} codes in ${count(parts.length || Object.keys(codeSystems).length)} systems` : "";
  const auditScope = audited !== undefined ? ` from ${count(audited)} files${audited === originalCodeAudit.files.length ? ` captured ${originalAuditDate}` : ""}` : "";
  const validation = num(totals.occurrences) ? `<details class="methods code-sources"><summary>How we checked hospital codes</summary>
    <p>The original audit checked ${count(Number(totals.occurrences))} reported code occurrences${html(auditScope)}. We checked the system and effective dates against the available published releases.</p>
    ${checkable(obj(body.by_outcome))}${outcomeBars(obj(body.by_outcome))}<p>${a(codeAuditPath, "Original audit results (JSON)")}</p></details>` : "";
  return `<div class="code-index">${section("Browse by code system", html(summary), `<ul class="code-systems">${systems}</ul>`)}${validation}</div>`;
}

function codeUsage(system: string, code: string, body: Row) {
  const cells: string[] = [];
  const cell = (label: string, figure: string, note: string) => `<div><dt>${html(label)}</dt><dd>${figure}${note ? `<span>${note}</span>` : ""}</dd></div>`;
  const reported = Object.entries(obj(body.reported_as)).filter(([, v]) => typeof v === "number").sort(([, p], [, q]) => (q as number) - (p as number));
  if (num(body.files) !== undefined) {
    cells.push(cell("Files in the code release", `<strong class="code-word">${count(num(body.files)!)}</strong>`,
      html([num(body.occurrence_rows) !== undefined ? `${count(num(body.occurrence_rows)!)} reported rows` : "",
        reported.length ? `Reported as ${reported.map(([k, v]) => `${k} in ${count(v as number)}`).join(", ")}` : ""].filter(Boolean).join(" · "))));
  }
  const limits = obj(body.asp_payment_limits);
  const quarters = Object.keys(limits).sort();
  if (quarters.length) {
    const series = quarters.map(q => num(obj(limits[q]).limit) ?? null);
    const last = quarters.at(-1)!, value = num(obj(limits[last]).limit), unit = dosage(obj(limits[last]).dosage);
    const first = series.find(v => v !== null);
    const change = value !== undefined ? changeFrom(value, first, quarterName(quarters[series.indexOf(first ?? null)] ?? "")) : undefined;
    cells.push(cell(`Medicare limit${unit ? ` per ${unit}` : ""}`, value !== undefined ? `<span class="band-figure"><strong>${usd(value)}</strong>${sparkline(series, `Part B payment limit by quarter, ${quarterName(quarters[0]!)}–${quarterName(last)}`)}</span>${change ? `<span class="band-change">${html(change)}</span>` : ""}` : "",
      html(value !== undefined ? `Part B payment limit, ${quarterName(last)}` : "No Part B limit this quarter")));
  }
  const inEffect = strings(body.in_effect_quarters);
  if (inEffect.length || quarters.length) {
    const keys = [...new Set([...quarters, ...inEffect])].sort();
    const on = new Set(inEffect);
    cells.push(cell("Quarters in effect", quarterStrip(keys.map(k => ({ key: k, label: quarterName(k), inEffect: on.has(k), noLimit: quarters.length > 0 && !(k in limits) })), `${system} ${code}: quarters in effect`), ""));
  } else if (str(body.added)) {
    cells.push(cell("Dates in the classification", `<strong class="code-word">${html(str(body.added))}</strong>`, html(str(body.ended) ? `Ended ${str(body.ended)}` : "Added")));
  }
  return cells.length ? `<dl class="figure-band code-columns">${cells.join("")}</dl>` : "";
}

async function codeCrosswalk(db: CommonsDb, system: string, body: Row) {
  const toBilling = system === "NDC";
  const packages = toBilling
    ? list(body.crosswalk_codes).map(entry => {
        const [kind, code] = str(entry.code).split(":");
        return { kind, code, terms: list(entry.terms) };
      })
    : list(body.crosswalk_ndcs).map(entry => ({ kind: "NDC", code: str(entry.ndc), terms: list(entry.terms) }));
  if (toBilling) for (const code of strings(body.asp_hcpcs)) {
    if (!packages.some(entry => entry.kind === "HCPCS" && entry.code === code)) packages.push({ kind: "HCPCS", code, terms: [] });
  }
  const valid = packages.filter(entry => codeSystems[entry.kind] && entry.code && codePattern.test(entry.code));
  if (!valid.length) return "";
  const shown = valid.slice(0, 12);
  const linked = new Set(strings(body.listed_hcpcs).map(code => `HCPCS:${code}`));
  const candidates = shown.filter(entry => !toBilling || entry.kind !== "HCPCS").map(({ kind, code }) => [kind, code]);
  for (const result of await knownCodeKeys(db, candidates)) linked.add(`${str(result.system)}:${str(result.code)}`);
  const cells = shown.map(({ kind, code, terms }) => {
    const label = codeIdentifier(kind, code);
    const latest = terms.filter(term => strings(term.quarters).length).sort((p, q) => (strings(q.quarters).at(-1) ?? "").localeCompare(strings(p.quarters).at(-1) ?? ""))[0];
    const quarter = strings(latest?.quarters).at(-1);
    const unit = dosage(latest?.hcpcs_dosage);
    const quantity = str(latest?.bill_units_pkg) || str(latest?.bill_units);
    return [linked.has(`${kind}:${code}`) ? a(codeUrl(kind, code), label) : html(label),
      html(unit || "—"), html(quantity || "—"), html(quarter ? quarterName(quarter) : "—")];
  });
  const head = toBilling ? "Medicare billing code" : "Drug package";
  return section(toBilling ? "Medicare billing codes for this package" : "Drug packages billed under this code",
    a(drugCrosswalkSource.href, drugCrosswalkSource.label),
    table("Most recent published conversion for each match", [head, "Amount per billing unit", "Billing units per package", "Quarter"], cells)
      + (valid.length > cells.length ? muted(`Showing ${cells.length} of ${valid.length} matches. Download the code record for the full crosswalk.`) : ""));
}

function codePriceFiles(filings: Filing[]) {
  if (!filings.length) return "";
  const listOf = (items: typeof filings) => items.length ? `<ul class="code-filings">${items.map(file => {
    const links = file.reportedCodes.map(raw => {
      const href = `${base}?${new URLSearchParams({ view: "prices", file: file.id, sha256: file.sha256, code: raw })}#price-results`;
      return `<a href="${html(href)}" aria-label="${html(`See prices for ${raw} in the ${file.name} file`)}">See prices for ${html(raw)}</a>`;
    });
    const source = [file.publisher !== file.name ? file.publisher : "", file.updated ? `File dated ${file.updated}` : ""].filter(Boolean);
    return `<li><div><b>${html(file.name)}</b>${source.length ? `<div class="code-file-source">${html(source.join(", "))}</div>` : ""}</div>
      <span>${links.join(" ")}</span></li>`;
  }).join("")}</ul>` : "";
  const first = filings.slice(0, 5), more = filings.slice(5);
  return section("Hospital price files reporting this code", `${count(filings.length)} indexed ${filings.length === 1 ? "file" : "files"}`,
    `<p>Each file lists the locations it covers. A shared file may report different rates by location. Check the code system in the original rows.</p>${listOf(first)}
    ${more.length ? `<details class="methods code-more-filings"><summary>Show ${count(more.length)} more ${more.length === 1 ? "file" : "files"}</summary>${listOf(more)}</details>` : ""}`, "code-price-files");
}

async function codeDetail(db: CommonsDb, system: string, code: string, body: Row, form: string, activeFilings: Filing[]) {
  const concept = codeConcept(system, code, body);
  const identifier = codeIdentifier(system, code);
  const vocabulary = codeSystems[system];
  const partial = concept.officialTitle && concept.officialTitle !== concept.title;
  const definition = `<header class="code-heading">
    <p class="record-kind">${a(`${base}?view=${codesView}`, "Billing codes")} <span aria-hidden="true">/</span> ${a(codeUrl(system, ""), vocabulary?.name ?? system)}</p>
    <p class="code-identity">${html(identifier)}</p><h1>${html(concept.title)}</h1>
    <p class="code-deck">${html(concept.scope)}</p>
    ${concept.titleBasis ? `<p class="code-basis">${html(concept.titleBasis)}</p>` : ""}
  </header>`;
  const crosswalk = await codeCrosswalk(db, system, body);
  const filings = codePriceFiles(activeFilings);
  const drugLink = body.has_drug_prices ? a(`${base}?view=${drugPricesView}&drug=${code}`, "Compare hospital drug prices") : "";
  const priceLink = filings ? a("#code-price-files", "See published hospital prices") : "";
  const matchingGroups = system === "APR-DRG" && /^\d{3}-[1-4]$/.test(code) ? a(codeUrl(system, code.slice(0, 4)), "See other severity levels") : "";
  const otherCodes = /\d/.test(code) && ["MS-DRG", "TRIS-DRG", "APC"].includes(system)
    ? a(`${base}?view=${codesView}&code=${encodeURIComponent(code)}`, "Look up this number across systems") : "";
  const downloads = a(`${api}/codes/${system}/${code}`, "Code record (JSON)");
  const actions = `<nav class="code-actions" aria-label="Code relationships and downloads">${[priceLink, drugLink, matchingGroups, otherCodes, downloads].filter(Boolean).join("")}</nav>`;
  const sources = `<section class="record-section code-sources"><h2>Sources</h2><ul>${concept.sources.map(link => `<li>${a(link.href, link.label)}</li>`).join("")}</ul>
    ${vocabulary?.owner ? `<p class="muted">The ${html(vocabulary.name)} codebook is published by ${html(vocabulary.owner)}. Use it for the official wording.</p>` : ""}
    ${(concept.notices ?? []).map(note => muted(html(note))).join("")}
  </section>`;
  const facts = concept.facts.length || partial ? section("How to read this code", "", `<dl class="code-facts">
    ${partial ? `<div><dt>Published title</dt><dd>${html(concept.officialTitle!)}</dd></div>` : ""}
    ${concept.facts.map(({ label, value, note }) => `<div><dt>${html(label)}</dt><dd><b>${html(value)}</b>${note ? `<span>${html(note)}</span>` : ""}</dd></div>`).join("")}</dl>`) : "";
  const values = obj(body.outcomes);
  const present = outcomes.filter(([key]) => Number(values[key]) > 0);
  const checks = present.length ? `<details class="methods code-validation"><summary>Code checks in this record</summary>${outcomeBars(values)}
    <p>These results cover the files used to build this code record. See the ${a(codeAuditPath, `original ${originalCodeAudit.files.length}-file audit`)} for the files captured ${html(originalAuditDate)}.</p></details>` : "";
  return page(200, definition, `${actions}${facts}${codeUsage(system, code, body)}${crosswalk}${filings}${checks}${sources}<details class="methods code-next"><summary>Look up another code</summary>${form}</details>`,
    `${concept.title} | ${identifier}`);
}

/** /discover/data?view=codes[&system=][&code=] */
export async function codePanelPage(db: CommonsDb, params: URLSearchParams, origin: string, compareFilings = false): Promise<Result> {
  const requested = (params.get("system") || "NAME").toUpperCase();
  const rawInput = (params.get("code") || "").trim();
  const typed = requested === "NAME" ? /^(.*?)\s+([A-Z0-9][A-Z0-9.-]{0,15})$/i.exec(rawInput) : null;
  const explicit = typed && /\d/.test(typed[2]!) ? systemLabels.find(([id, label]) => [id, label.toUpperCase()].includes(typed[1]!.toUpperCase()))?.[0] : undefined;
  const system = explicit ?? requested;
  const input = explicit ? typed![2]! : rawInput;
  const heading = system === "NAME" ? "Billing codes" : systemName(system);
  const form = codeForm(system, input);
  const intro = system === "NAME" ? (input ? "" : "Look up what a code represents and where it appears in regional hospital price files.") : codeSystems[system]?.scope ?? "";
  const results = (body: string, status = 200) => page(status, `<header class="code-heading">${system !== "NAME" ? `<p class="record-kind">${a(`${base}?view=${codesView}`, "Billing codes")}</p>` : ""}
    <h1>${html(heading)}</h1>${intro ? `<p class="code-deck">${html(intro)}</p>` : ""}</header>`, form + body, heading);
  if ((system !== "NAME" && !Object.hasOwn(codeSystems, system)) || rawInput.length > 100) {
    return results(muted("Choose a listed code system and enter up to 100 characters."), 400);
  }
  if (system === "NAME" && !input) {
    const { about, summary } = await readCodeIndex(db);
    const comparison = compareFilings ? '<section id="filing-compare" aria-label="Compare hospital filings" hidden></section>' : "";
    return results(comparison + codeIndex(summary, about));
  }
  const literal = system === "NDC" || system === "NAME" ? exactNdcInput(input) : input;
  const code = literal.toUpperCase();
  const byCode = codePattern.test(code) && (/\d/.test(code) || code.length <= 2);
  try {
    if (system === "NAME" && byCode) {
      const exact = await exactCodeMatches(db, code);
      if (exact.length) return results(section("Matching codes", "", codeResults(exact.map(r => codeResult(str(r.system), str(r.code), r)))));
    }
    if (system !== "NAME" && (!input || byCode)) {
      const after = params.get("after");
      const tryExact = input && !after;
      const exact = tryExact ? await readCodePanel(db, system, code) : undefined;
      if (exact?.body && exact.filings) return await codeDetail(db, system, code, exact.body, form, exact.filings);
      if (tryExact && !exact) return results(muted("Code meanings are unavailable right now."), 503);
      const lookup = codeReader(db, origin, exact?.current);
      const query = new URLSearchParams({ system, size: "20", ...(code ? { prefix: code } : {}), ...(after ? { after } : {}) });
      const matches = await lookup("/codes?" + query);
      if (matches.status !== 200) return results(muted("Code meanings are unavailable right now."), 503);
      const rows = list(matches.body.codes);
      if (!rows.length) return results(muted(`No hospital price file in the region lists this code as ${html(system)}.${system === "HCPCS" && /^\d{4}[0-9A-Z]$/.test(code) ? ` It has the form of a CPT code: ${a(codeUrl("CPT", code), "CPT " + code)}.` : ""}`), 404);
      const next = str(matches.body.next_after);
      const more = next ? a(codeUrl(system, code) + "&after=" + encodeURIComponent(next), "Next codes") : "";
      return results(section(code ? "Codes starting with " + code : "Codes in " + heading,
        a(`${api}/codes?${query}&format=csv`, "Page CSV"), codeResults(rows.map(r => codeResult(system, str(r.code), r))) + more));
    }
    const query = new URLSearchParams({ kind: "code", size: "25", q: input, ...(system !== "NAME" ? { system } : {}) });
    const [hits, examples, recovered] = await Promise.all([unifiedData(db, "/search?" + query, origin), exampleMatches(db, system, input), recoveredPackageMatches(db, system, input)]);
    const official = list(hits.body.results).flatMap(r => {
      const [kind, value] = str(r.id).split(":");
      if (!kind || !value || !codeSystems[kind]) return [];
      if (codeSystems[kind]?.owner) return [codeResult(kind, value, {})];
      const name = publicIndexTitle(kind, str(r.name));
      return [{ system: kind, code: value, name: name || codeResult(kind, value, {}).name }];
    });
    const key = (row: CodeResult) => `${row.system}:${row.code}`;
    const reviewed = new Set(examples.map(key));
    const current = [...examples, ...official.filter(row => !reviewed.has(key(row)))];
    const indexed = new Set(current.map(key));
    const found = [...current, ...recovered.filter(row => !indexed.has(key(row)))];
    if (found.length) return results(section("Matching codes", "", codeResults(found.slice(0, 25)) + (hits.body.note || found.length > 25 ? muted("Add another word to narrow the matches.") : "")));
    return hits.status === 200 ? results(muted("No name matched. Try a shorter term or browse by code prefix."))
      : results(muted("Name search is unavailable. Select a code system to browse."), 503);
  } catch (error) {
    if (!(error instanceof QueryError)) throw error;
    return results(muted(html(error.message)), 400);
  }
}
