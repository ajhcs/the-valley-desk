import type { CommonsDb } from "./commons";
import { changeFrom, figureBand, quarterStrip, ratioLedger, sparkline, type RatioMark, type RatioRow, type Tile } from "./commons-charts";
import { codeMeaningsData } from "./code-meanings";
import { countyNames, QueryError } from "./commons-query";
import { count, html } from "../ingest/public-directory-ui";

// The drug price views of the Commons pricing design (D1–D6): hospital amounts per HCPCS billing unit
// as ratios to Medicare's Part B payment limit, drawn with ratioLedger. Every page makes one call to the
// code-meanings routes, which read the release row plus one precomputed page row (D4 reads its payer
// lines as well), so a page costs what its API answer costs. The view picks, orders and formats what
// the loader computed and adds no totals of its own. No script is needed: filters are one GET form, and
// ledger rows carry data-tip readouts for public/directory-charts.js.

type Row = Record<string, unknown>;
type Result = { status: number; title: string; content: string };
type Plan = "" | "other" | "medicare" | "medicaid";
type Order = "" | "spending" | "median" | "spread" | "name";
type State = { drug?: string; file?: string; plan: Plan; amounts: "" | "cost"; county?: string; order: Order; all: boolean };
type Option = [value: string, label: string];

export const drugPricesView = "drug-prices";
export const codesView = "codes";
const base = "/discover/data";
const api = "/api/data/v1";
const title = "Drug prices against Medicare";
const drugPattern = /^[A-Za-z0-9]{1,16}$/;
const filePattern = /^[a-f0-9]{16}$/;
const systemPattern = /^[A-Za-z0-9-]{2,16}$/;
const codePattern = /^[A-Za-z0-9][A-Za-z0-9.-]{0,15}$/;
/** The overview ledger opens on the 30 drugs with the most 2024 Part B spending. */
const firstRows = 30;
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const planLabels: Record<Plan, string> = { "": "All plan types", other: "Commercial and other", medicare: "Medicare plans", medicaid: "Medicaid plans" };
const planMark: Record<Exclude<Plan, "">, RatioMark> = { other: "other", medicare: "medicare", medicaid: "medicaid" };
const planKind: Record<Exclude<Plan, "">, string> = { other: "negotiated_other", medicare: "negotiated_medicare", medicaid: "negotiated_medicaid" };
const planField: Record<Exclude<Plan, "">, string> = { other: "commercial", medicare: "medicare", medicaid: "medicaid" };
const planHead: Record<Exclude<Plan, "">, string> = { other: "Commercial median", medicare: "Medicare plans median", medicaid: "Medicaid plans median" };
const planTip: Record<Exclude<Plan, "">, string> = { other: "Commercial and other", medicare: "Medicare plans", medicaid: "Medicaid plans" };

// The cautions of design section 9, worded once.
const caution = {
  ratio: "Each amount per HCPCS billing unit ÷ Medicare's Part B limit for its quarter.",
  separate: "Charges, cash prices and negotiated rates are separate marks, never added together.",
  band: "Ratios outside 0.25–40× are left out as unit mismatches: the band is a plausibility test, not a finding.",
  bill: "A reported rate is not a patient bill, and a ratio is not an acquisition cost.",
  estimate: "ESTIMATE. Not an acquisition cost.",
  awp: "Vaccines are paid at 95% of AWP; the ASP lines do not apply.",
  coinsurance: "Coinsurance applies after the Part B deductible.",
} as const;
const cautionLine = (text: string) => `<p class="caution-line">${html(text)}</p>`;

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
/** "1 MG" → "1 mg", "10 ML" → "10 mL". */
const dosage = (v: unknown) => str(v).toLowerCase().replace(/\bml\b/g, "mL").trim();
const ndcLabel = (ndc: string) => /^\d{11}$/.test(ndc) ? `${ndc.slice(0, 5)}-${ndc.slice(5, 9)}-${ndc.slice(9)}` : ndc;
const words = (v: string) => v.replaceAll("_", " ");
const a = (href: string, label: string) => `<a href="${html(href)}">${html(label)}</a>`;
const section = (label: string, scope: string, body: string, id = "") =>
  `<section class="record-section"${id ? ` id="${id}"` : ""}><h2 class="label-row">${html(label)}${scope ? `<span class="section-scope">${scope}</span>` : ""}</h2>${body}</section>`;
const insight = (spans: string[]) => spans.some(Boolean) ? `<p class="insight">${spans.filter(Boolean).map((s) => `<span>${s}</span>`).join("")}</p>` : "";
const muted = (text: string) => `<p class="muted">${text}</p>`;
const drugName = (d: Row) => str(d.brand) || str(d.generic) || str(d.code) || str(d.drug);

function table(caption: string, head: string[], rows: string[][], numeric: number[] = []) {
  if (!rows.length) return "";
  const cell = (v: string, i: number) => i === 1 ? `<th scope="row">${v}</th>` : `<td${numeric.includes(i) ? ' class="num"' : ""}>${v}</td>`;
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
  return {
    drug: drug?.toUpperCase(), file, county,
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
  if (s.all) p.set("rows", "all");
  return `${base}?${p}`;
}
/** Links between drug pages keep the plan type, amounts and county; order and rows belong to one ledger. */
const link = (state: State, changes: Partial<State>) =>
  pageUrl({ plan: state.plan, amounts: state.amounts, county: state.county, order: "", all: false }, changes);

const menuItems = [[drugPricesView, "Drugs", true], ["prices", "Price files", true], ["rate-schedules", "Rate schedules", false], [codesView, "Codes", false]] as const;

/** The Prices sub-row under the hospital-nav Prices tab: Drugs · Price files · Rate schedules · Codes. */
export function pricesMenu(view: string, county = "") {
  const fips = county in countyNames ? county : "";
  return `<nav class="comparison-menu" aria-label="Prices">${menuItems.map(([target, label, withCounty]) => {
    const p = new URLSearchParams({ view: target });
    if (withCounty && fips) p.set("county", fips);
    return `<a href="${html(`${base}?${p}`)}"${target === view ? ' aria-current="page"' : ""}>${label}</a>`;
  }).join("")}</nav>`;
}

/** One GET form: Drug · Hospital · Plan type · Amounts · County · Order, and one Apply. Options come from rows the page already read. */
function filterRow(state: State, drugs: Option[], files: Option[], orders: Option[]) {
  const option = (value: string, label: string, current = "") => `<option value="${html(value)}"${value === current ? " selected" : ""}>${html(label)}</option>`;
  const select = (label: string, name: string, choices: Option[], current = "") =>
    `<label><span>${label}</span><select name="${name}">${choices.map(([v, l]) => option(v, l, current)).join("")}</select></label>`;
  const withCurrent = (choices: Option[], current: string | undefined, fallback: string) =>
    current && !choices.some(([v]) => v === current) ? [...choices, [current, fallback] as Option] : choices;
  return `<form class="rr-form is-row" action="${base}" method="get"><input type="hidden" name="view" value="${drugPricesView}">
    ${select("Drug", "drug", [["", "All drugs"], ...withCurrent(drugs, state.drug, state.drug ?? "")], state.drug)}
    ${select("Hospital", "file", [["", "All hospital files"], ...withCurrent(files, state.file, state.file ?? "")], state.file)}
    ${select("Plan type", "plan", (Object.keys(planLabels) as Plan[]).map((k) => [k, planLabels[k]]), state.plan)}
    ${select("Amounts", "amounts", [["", "All amounts"], ["cost", "Estimated cost"]], state.amounts)}
    ${select("County", "county", [["", "All nine counties"], ...Object.entries(countyNames)], state.county)}
    ${select("Order", "order", orders, state.order)}
    <button class="button primary" type="submit">Apply</button></form>`;
}
const drugOrders: Option[] = [["", "Part B spending"], ["median", "Median"], ["spread", "Spread"]];
const fileOrders: Option[] = [["", "Median"], ["spread", "Spread"], ["name", "Hospital name"]];
const lineOrders: Option[] = [["", "As filed"], ["median", "Median"]];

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
const noMedianKinds = [["negotiated_self_pay", "self-pay"], ["negotiated_supplement", "Medigap"], ["negotiated_military", "TRICARE"]] as const;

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
  if (apart.length) tips.push(`Lines in no median: ${apart.join(" · ")}`);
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
/** The routes answer a page-row generation with bands; an older generation is served as unavailable, never as a partial page. */
const hasPages = (body: Row) => "bands" in body;
/** The route's answer as data; a QueryError the route raises (a bad system or code) becomes a 400 answer. */
async function read(db: CommonsDb, path: string, origin: string) {
  try {
    return await codeMeaningsData(db, path, origin);
  } catch (error) {
    if (error instanceof QueryError) return { status: 400, body: { message: error.message } as Row };
    throw error;
  }
}

// ---- D1 and D5: the drug ledger and the figure band (the overview row)

function overviewBand(body: Row): string {
  const f = obj(body.figures), index = obj(f.limit_index);
  const tiles: Tile[] = [];
  const below = strings(f.negotiated_below_1).length;
  const negMedian = ratio(f.negotiated_median_drug);
  if (negMedian !== undefined) tiles.push({ label: "Negotiated, median drug", value: times(negMedian),
    note: `of the Medicare limit per billing unit · ${count(below)} of ${count(num(f.drugs_with_negotiated) ?? 0)} drugs below 1×` });
  const trend = strings(index.index).map((v) => num(v) ?? null);
  const quarters = strings(index.quarters);
  const change = num(index.change);
  if (change !== undefined && trend.length > 1) {
    const pct = change * 100;
    tiles.push({ label: "Medicare limit, median drug", value: `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`, trend,
      trendName: `Median Part B limit index, ${quarterName(quarters[0] ?? "")}–${quarterName(quarters.at(-1) ?? "")}`,
      change: changeFrom(trend.at(-1), trend[0], quarterName(quarters[0] ?? "")),
      note: `${count(num(index.drugs) ?? 0)} drugs priced in all ${quarters.length} quarters` });
  }
  const share = num(f.spending_share);
  tiles.push({ label: "Drugs with a ratio", value: `${count(num(f.drugs_with_ratio) ?? 0)} of ${count(num(f.drugs) ?? 0)}`,
    note: share !== undefined ? `the ${count(num(f.drugs) ?? 0)} are ${Math.round(share * 100)}% of 2024 Part B drug spending` : "" });
  tiles.push({ label: "Hospital files", value: `${count(num(f.files_with_ratios) ?? 0)} of ${count(num(f.files) ?? 0)}`, note: `${count(num(f.payer_lines) ?? 0)} payer lines` });
  return figureBand(tiles);
}

function overviewPage(body: Row, state: State): Result {
  const drugs = list(body.drugs);
  const files = list(body.files);
  const county = state.county ? obj(obj(body.by_county)[state.county]) : undefined;
  const countyMedians = obj(county?.negotiated);
  const cost = state.amounts === "cost";
  const where = state.county ? `${countyNames[state.county]} County` : "";
  // The figure each row is sorted and labelled by; "—" when the header's figure is missing.
  const valueOf = (d: Row) => cost ? ratio(d.cost_median)
    : state.county ? ratio(obj(countyMedians[str(d.code)]).median)
    : state.plan ? ratio(d[`${planField[state.plan]}_median`]) : ratio(d.neg_median);
  const spreadOf = (d: Row) => cost ? spread(ratio(d.cost_min), ratio(d.cost_max)) : spread(ratio(d.neg_min), ratio(d.neg_max));
  // D5 lists the drugs with an estimate; D1 keeps every drug, with "No amount in band" where it has none.
  const pool = cost ? drugs.filter((d) => ratio(d.cost_median) !== undefined) : drugs;
  const sorted = state.order === "median" ? ordered(pool, valueOf, 1) : state.order === "spread" ? ordered(pool, spreadOf, -1)
    : state.order === "name" ? [...pool].sort((p, q) => drugName(p).localeCompare(drugName(q))) : pool;
  const shown = state.all ? sorted : sorted.slice(0, firstRows);
  const rows: RatioRow[] = shown.map((d) => {
    const code = str(d.code), awp = d.awp === true, name = drugName(d);
    const v = valueOf(d);
    const head = { label: name, href: link(state, { drug: code }), rank: num(d.rank), code, awp };
    if (cost) {
      const hospitals = num(d.cost_hospitals);
      return { ...head, marks: v !== undefined ? [{ kind: "cost" as const, value: v }] : [], value: times(v), count: hospitals,
        ...(ratio(d.cost_min) !== undefined && ratio(d.cost_max) !== undefined ? { range: [ratio(d.cost_min)!, ratio(d.cost_max)!] as [number, number], rangeKind: "cost" as const } : {}),
        tip: `${name} ${code}\nEstimated cost ${times(v)} of the limit, median of ${count(hospitals ?? 0)} hospitals (${times(ratio(d.cost_min))}–${times(ratio(d.cost_max))})\nEstimate, not an acquisition cost` };
    }
    if (state.county) {
      const publishers = num(obj(countyMedians[code]).publishers);
      return { ...head, marks: v !== undefined ? [{ kind: "negotiated" as const, value: v }] : [], value: times(v), count: publishers,
        empty: "No negotiated line in this county",
        tip: `${name} ${code}\n${where}: negotiated ${times(v)}${publishers ? ` (${count(publishers)} ${publishers === 1 ? "publisher" : "publishers"})` : ""}\nRegion: ${times(ratio(d.neg_median))}` };
    }
    const marks: RatioRow["marks"] = [];
    const tips = [`${name} ${code}`];
    const median = (field: string) => ratio(d[`${field}_median`]);
    const describe = (label: string, field: string) => {
      const m = median(field), low = ratio(d[`${field}_min`]), high = ratio(d[`${field}_max`]), n = num(d[`${field}_publishers`]);
      if (m === undefined) return;
      const about = [low !== undefined && high !== undefined ? `${times(low)}–${times(high)}` : "", n !== undefined ? `${count(n)} ${n === 1 ? "publisher" : "publishers"}` : ""].filter(Boolean);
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
    return { ...head, marks, value: times(v), tip: tips.join("\n"),
      ...(!state.plan && low !== undefined && high !== undefined ? { range: [low, high] as [number, number] } : {}) };
  });
  const hidden = sorted.length - shown.length;
  const more = hidden > 0 ? `${a(pageUrl(state, { all: true }), `All ${count(sorted.length)} drugs`)} · ${count(hidden)} more rows` : undefined;
  const awpShown = shown.some((d) => d.awp === true);
  const valueHead = cost ? "Median · hospitals" : state.county ? `${countyNames[state.county]} median` : state.plan ? planHead[state.plan] : "Negotiated median";
  const caption = cost
    ? `${html(caution.estimate)} A hospital's median gross charge per billing unit × its drug cost-to-charge ratio from its latest cost report, ÷ the limit. The bar spans hospitals; the tick is their median.`
    : `${html(caution.ratio)} ${html(caution.separate)} ${html(caution.band)}`;
  const ledger = ratioLedger([{ rows }], {
    name: cost ? "Estimated hospital drug cost against Medicare's payment limit" : `${where ? where + ": " : ""}Part B drugs, hospital amounts per billing unit against Medicare's payment limit`,
    valueHead, caption, legend: legendFor(state, true),
    rangeNote: cost ? "Estimated cost range across hospitals" : !state.plan && !state.county ? "Negotiated range across hospitals" : undefined,
    axisName: cost ? "Estimated cost ÷ Medicare limit" : undefined, more,
  });
  const csv = `${a(`${api}/drug-prices?format=csv`, "CSV")} · ${a(`${api}/drug-prices`, "JSON")}`;
  const scope = cost ? `${count(pool.length)} drugs with an estimate · ${csv}`
    : state.county ? `${html(where)} · ${count(num(county?.files) ?? 0)} hospital files · ${csv}`
    : `Top ${count(drugs.length)} by 2024 spending · ${csv}`;
  const dataTable = cost
    ? table("Same data as a table", ["Rank", "Drug", "Code", "Estimated cost, median", "Range", "Hospitals"],
      sorted.map((d) => [String(num(d.rank) ?? ""), html(drugName(d)), html(str(d.code)), times(ratio(d.cost_median)), `${times(ratio(d.cost_min))}–${times(ratio(d.cost_max))}`, count(num(d.cost_hospitals) ?? 0)]), [0, 3, 4, 5])
    : table("Same data as a table", ["Rank", "Drug", "Code", valueHead, "Negotiated range", "Cash", "Gross", "Publishers"],
      sorted.map((d) => [String(num(d.rank) ?? ""), html(drugName(d)), html(`${d.awp === true ? "AWP " : ""}${str(d.code)}`), times(valueOf(d)),
        ratio(d.neg_min) !== undefined ? `${times(ratio(d.neg_min))}–${times(ratio(d.neg_max))}` : "—", times(ratio(d.cash_median)), times(ratio(d.gross_median)), String(num(d.neg_publishers) ?? "—")]), [0, 3, 4, 5, 6, 7]);
  const est = obj(body.estimated_cost);
  const costLine = cost && Object.keys(est).length ? insight([
    `Drug cost-to-charge, <b>${count(num(est.hospitals) ?? 0)}</b> hospitals: median <b>${(num(est.drug_ccr_median) ?? 0).toFixed(3)}</b> (${(num(est.drug_ccr_min) ?? 0).toFixed(3)}–${(num(est.drug_ccr_max) ?? 0).toFixed(3)})`,
    `Median estimate below the limit for <b>${count(num(est.drugs_below_1) ?? 0)}</b> of ${count(num(est.drugs) ?? 0)} drugs`,
  ]) : "";
  const mixed = state.county && state.plan && !cost ? muted("County medians pool every plan type; the plan type applies to the regional ledger.") : "";
  const label = cost ? "Estimated cost" : "Part B drugs";
  const fileOptions: Option[] = files.map((f) => [str(f.file), str(f.display_name) || str(f.file)] as Option).sort(([, p], [, q]) => p.localeCompare(q));
  const drugOptions: Option[] = drugs.map((d) => [str(d.code), `${drugName(d)} · ${str(d.code)}`]);
  return {
    status: 200, title: cost ? "Estimated hospital drug cost" : state.county ? `${title} · ${countyNames[state.county]} County` : title,
    content: `<div class="rr-view pricing-view">${srTitle(cost ? "Estimated hospital drug cost against Medicare" : title)}
      ${filterRow(state, drugOptions, fileOptions, drugOrders)}${overviewBand(body)}${costLine}
      ${section(label, scope, `${mixed}${ledger || muted("No drug has an amount for this selection.")}${dataTable}${cautionLine(caution.bill)}${awpShown && !cost ? cautionLine(caution.awp) : ""}`, "drugs")}</div>`,
  };
}

// ---- D2: one drug across hospital files (the drug row with its files)

function drugHead(drug: Row): string {
  const system = str(drug.system);
  const latest = obj(drug.latest_limit);
  const limits = list(drug.limits_by_quarter);
  const quarters = limits.map((q) => str(q.quarter)).filter(Boolean);
  const inEffect = new Set(strings(drug.in_effect_quarters));
  const rbcs = obj(drug.rbcs);
  // CPT descriptors belong to the AMA and are never shown, whatever a row carries.
  const descriptor = system === "CPT" ? "Not published: AMA licence" : str(drug.descriptor);
  const category = str(rbcs.category) ? `${str(rbcs.category)}${str(rbcs.id) ? ` (${str(rbcs.id)})` : ""}` : "";
  // A quarter in effect with no Part B limit is an open square (design section 8).
  const strip = quarters.length ? quarterStrip(limits.filter((q) => str(q.quarter)).map((q) => ({ key: str(q.quarter), label: quarterName(str(q.quarter)), inEffect: inEffect.has(str(q.quarter)), noLimit: num(q.payment_limit) === undefined })),
    `${drugName(drug)} ${str(drug.code)}: quarters in effect, ${quarterName(quarters[0]!)}–${quarterName(quarters.at(-1)!)}`) : "";
  const inEffectCell = `<div><dt>In effect</dt><dd>${strip}<span>${html([descriptor, category].filter(Boolean).join(" · "))}</span></dd></div>`;
  const payment = num(latest.payment_limit);
  const unit = dosage(latest.dosage);
  const awp = str(latest.limit_basis) === "awp" || drug.awp === true;
  const series = limits.map((q) => num(q.payment_limit) ?? null);
  const first = series.find((v) => v !== null);
  const firstKey = quarters[series.findIndex((v) => v !== null)] ?? "";
  // The latest limit can be older than the latest quarter (a code that lost its limit): say so beside the figure.
  const current = quarters.at(-1);
  const limitCell = payment !== undefined
    ? `<div><dt>Medicare limit${unit ? ` per ${html(unit)}` : ""}</dt><dd><span class="band-figure"><strong>${usd(payment)}</strong>${sparkline(series, `Part B payment limit per ${unit || "billing unit"} by quarter`)}</span>${(() => { const c = changeFrom(payment, first, quarterName(firstKey)); return c ? `<span class="band-change">${html(c)}</span>` : ""; })()}<span>${awp ? "95% of AWP" : "ASP + 6%"}, ${html(quarterName(str(latest.quarter)))}${current && str(latest.quarter) !== current ? `. No Part B limit this quarter (${html(quarterName(current))})` : ""}</span></dd></div>`
    : `<div><dt>Medicare limit</dt><dd><span>No Part B limit this quarter</span></dd></div>`;
  const co = obj(drug.coinsurance);
  const perUnit = num(co.per_unit), pct = num(co.pct), deductible = num(co.deductible);
  const coUnit = dosage(co.dosage) || unit;
  const coCell = perUnit !== undefined
    ? `<div><dt>Medicare coinsurance</dt><dd><span class="band-figure"><strong>${usd(perUnit)}</strong></span><span>per ${html(coUnit || "billing unit")}${pct !== undefined ? `, ${Math.round(pct * 10) / 10}% of the limit` : ""}${co.deductible_applies === false ? "; the deductible does not apply" : deductible !== undefined ? ` after the $${count(deductible)} deductible` : ""}${str(co.quarter) && str(co.quarter) !== current ? `, ${html(quarterName(str(co.quarter)))}` : ""}</span></dd></div>`
    : "";
  return `<dl class="figure-band code-columns">${inEffectCell}${limitCell}${coCell}</dl>`;
}

/** Files with identical rollups share a row marked ×n; display names that repeat carry their CCN. */
function fileGroups(files: Row[]) {
  const names = new Map<string, number>();
  for (const f of files) names.set(str(f.display_name) || str(f.name), (names.get(str(f.display_name) || str(f.name)) ?? 0) + 1);
  const label = (f: Row) => {
    const name = str(f.display_name) || str(f.name) || str(f.file);
    return (names.get(name) ?? 0) > 1 && str(f.ccn) ? `${name} · CCN ${str(f.ccn)}` : name;
  };
  const groups = new Map<string, Row[]>();
  for (const f of files) {
    const key = JSON.stringify([f.kinds, f.estimated_cost_ratio ?? null]);
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return [...groups.values()].map((members) => ({ first: members[0]!, members, label: label(members[0]!) + (members.length > 1 ? ` ×${members.length}` : "") , names: members.map(label) }));
}

const status340b: Record<string, string> = {
  participating: "participating", ended: "registration ended", future: "registration not yet started",
  none: "no registration", outside_region: "registered outside the nine counties", unmapped: "not mapped",
};

function drugPage(body: Row, state: State): Result {
  const drug = obj(body.drug);
  const code = str(drug.code) || state.drug!;
  const name = drugName(drug);
  const all = list(body.files);
  const files = state.county ? all.filter((f) => f.county_fips === state.county) : all;
  const groups = fileGroups(files);
  const rows = groups.map((g) => {
    const f = g.first;
    const tip = [g.names.length > 1 ? `${g.names.length} files with the same ratios: ${g.names.join("; ")}` : g.label, str(f.publisher), `340B: ${status340b[str(f.program_340b)] ?? "not mapped"}`].filter(Boolean).join("\n");
    return rollupRow(obj(f.kinds), ratio(f.estimated_cost_ratio), state, { label: g.label, href: link(state, { drug: code, file: str(f.file) }), tip });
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
    caption: cost
      ? `${html(caution.estimate)} Gross charge × the hospital's drug cost-to-charge ratio, ÷ the limit; hospitals without a mapped cost report have no tick.`
      : `${count(files.length)} hospital ${files.length === 1 ? "file lists" : "files list"} ${html(name)} in band; files with identical ratios share a row (×n). Each mark is the median of its payer lines' medians. ${html(caution.separate)}`,
  });
  const regional = obj(drug.regional), neg = obj(regional.negotiated);
  const inFiles = obj(drug.in_price_files);
  const publishers = num(neg.publishers);
  // Fewer than three files: the counts stand alone, with no median claim.
  const few = all.length < 3;
  const ndcs = list(drug.ndcs).slice(0, 4).map((n) => {
    const qty = str(n.pkg_qty), size = str(n.pkg_size), units = str(n.bill_units_pkg);
    return `<b>${html(ndcLabel(str(n.ndc)))}</b> ${html([qty && size ? `${qty} × ${size}` : "", units ? `${units} billing units` : ""].filter(Boolean).join(", "))}${num(n.files) !== undefined ? ` · ${count(num(n.files)!)} ${num(n.files) === 1 ? "file" : "files"}` : ""}`;
  });
  const line = insight([
    num(inFiles.files) !== undefined ? `In <b>${count(num(inFiles.files)!)}</b> price files · <b>${count(num(inFiles.rows) ?? 0)}</b> rows` : "",
    few ? `${count(all.length)} hospital ${all.length === 1 ? "file" : "files"} with a ratio`
      : ratio(neg.median_ratio) !== undefined ? `Negotiated median <b>${times(ratio(neg.median_ratio))}</b>${publishers !== undefined ? ` across ${count(publishers)} publishers` : ""}` : "",
    ...ndcs,
  ]);
  const scope = `${count(rows.length)} ${rows.length === 1 ? "row" : "rows"} from ${count(files.length)} ${files.length === 1 ? "file" : "files"}${state.county ? ` in ${html(countyNames[state.county]!)} County` : ""} · ${a(`${api}/drug-prices/${code}?format=csv`, "CSV")} · ${a(`${api}/drug-prices/${code}`, "JSON")}`;
  const fileOptions: Option[] = all.map((f) => [str(f.file), str(f.display_name) || str(f.name) || str(f.file)] as Option).sort(([, p], [, q]) => p.localeCompare(q));
  const cautions = [caution.bill, ...(awp ? [caution.awp] : []), ...(obj(drug.coinsurance).per_unit ? [caution.coinsurance] : [])].map(cautionLine).join("");
  return {
    status: 200, title: `${name} ${code} · ${title}`,
    content: `<div class="rr-view pricing-view"><p class="record-kind">${a(link(state, {}), "All drugs")}</p>
      <h1 class="drug-title">${html(name)} <span>${awp ? "AWP " : ""}${html(code)}</span></h1>
      ${drugHead(drug)}${line}
      ${filterRow(state, [[code, `${name} · ${code}`]], fileOptions, fileOrders)}
      ${section("At each hospital", scope, `${ledger || muted(state.county ? `No hospital file in ${html(countyNames[state.county]!)} County lists ${html(name)} in band.` : `No hospital file lists ${html(name)} in band.`)}${cautions}`, "hospitals")}</div>`,
  };
}

// ---- D3: one hospital file across drugs (the price-file row)

function filePage(body: Row, state: State): Result {
  const name = str(body.display_name) || str(body.name) || str(body.file);
  const file = str(body.file) || state.file!;
  const drugs = list(body.drugs);
  const rows = drugs.map((d) => {
    const code = str(d.drug) || str(d.code);
    return rollupRow(obj(d.kinds), ratio(d.estimated_cost_ratio), state, {
      label: drugName(d), href: link(state, { drug: code, file }), rank: num(d.rank), code, awp: d.awp === true, tip: `${drugName(d)} ${code}` });
  });
  const sorted = state.order === "median" ? ordered(rows, (r) => r.sortValue, 1) : state.order === "spread" ? ordered(rows, (r) => r.spreadValue, -1)
    : state.order === "name" ? [...rows].sort((p, q) => p.label.localeCompare(q.label)) : rows;
  const cost = state.amounts === "cost";
  const ledger = ratioLedger([{ rows: sorted }], {
    name: `${name}: each drug against Medicare's payment limit`, valueHead: cost ? "Estimated cost" : planHead[state.plan || "other"],
    legend: legendFor(state), rangeNote: !cost && !state.plan ? "Negotiated range, all plans" : undefined,
    axisName: cost ? "Estimated cost ÷ Medicare limit" : undefined,
    caption: cost ? `${html(caution.estimate)} Gross charge × this hospital's drug cost-to-charge ratio, ÷ the limit.` : `${html(caution.ratio)} ${html(caution.separate)}`,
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
    : `${base}?view=340b${str(body.county_fips) in countyNames ? `&county=${str(body.county_fips)}` : ""}`;
  const dsh = num(p340.dsh_pct);
  const compared = str(adm.compared_to_national);
  const fy = /^(\d{4})/.exec(str(ccr.fiscal_year_end))?.[1];
  const head = insight([
    html([str(body.publisher), str(body.updated) ? `file of ${str(body.updated)}` : ""].filter(Boolean).join(" · ")),
    str(convention.decision) ? `Amounts read as <b>${html(words(str(convention.decision)))}</b>${num(convention.drugs_tested) !== undefined ? ` (${count(num(convention.drugs_tested)!)} drugs tested)` : ""}` : "",
    ccn ? `CCN ${html(ccn)}` : "",
    num(ccr.value) !== undefined ? `Drug cost-to-charge <b>${num(ccr.value)!.toFixed(3)}</b>${fy ? ` (FY ${fy})` : ""}` : "",
    num(quality.stars) !== undefined ? `<b>${num(quality.stars)}</b> of 5 stars` : "",
    num(adm.rate_per_100) !== undefined ? `Chemotherapy admissions <b>${num(adm.rate_per_100)}</b> per 100${compared ? ` (${html(words(compared))}${num(adm.national_rate_per_100) !== undefined ? `; national ${num(adm.national_rate_per_100)}` : ""})` : ""}` : "",
  ]);
  const estLine = Object.keys(est).length && num(est.drugs) !== undefined
    ? `Estimated cost below the limit for <b>${count(num(est.drugs_below_1) ?? 0)}</b> of ${count(num(est.drugs)!)} drugs, median <b>${times(ratio(est.median))}</b>. Estimate, not an acquisition cost.`
    : html(str(body.estimated_cost_reason) ? `No estimated cost: ${str(body.estimated_cost_reason)}` : "No cost report mapped");
  const second = insight([
    estLine,
    `340B: ${a(p340Href, status340b[statusKey] ?? "not mapped")}${dsh !== undefined ? ` · DSH ${dsh.toFixed(2)}%` : ""}`,
    `${a(`${base}?view=prices&file=${file}`, "Price file")}${ccn ? ` · ${a(`${base}?view=hospital&id=facility:${ccn}`, "Hospital profile")}` : ""}`,
  ]);
  const scope = `${count(drugs.length)} ${drugs.length === 1 ? "drug" : "drugs"} · ${a(`${api}/drug-prices?file=${file}&format=csv`, "CSV")} · ${a(`${api}/drug-prices?file=${file}`, "JSON")}`;
  const drugOptions: Option[] = drugs.map((d) => [str(d.drug), `${drugName(d)} · ${str(d.drug)}`]);
  const awpShown = drugs.some((d) => d.awp === true);
  return {
    status: 200, title: `${name} · ${title}`,
    content: `<div class="rr-view pricing-view"><p class="record-kind">${a(link(state, {}), "All drugs")}</p>
      <h1>${html(name)}</h1>${head}${second}
      ${filterRow(state, drugOptions, [[file, name]], drugOrders)}
      ${section("Drugs at this hospital", scope, `${ledger || muted("This file lists no drug in band.")}${cautionLine(caution.bill)}${awpShown && !cost ? cautionLine(caution.awp) : ""}`, "drugs")}</div>`,
  };
}

// ---- D4: payer lines for one drug at one hospital file (head row plus at most 500 lines)

const lineGroups = [
  ["charge", "Charge and cash"], ["commercial_other", "Commercial and other plans"], ["medicare", "Medicare plans"],
  ["medicaid", "Medicaid plans"], ["self_pay_supplemental", "Self-pay, Medigap and TRICARE, in no median"],
] as const;
const groupPlan: Record<string, Plan> = { commercial_other: "other", medicare: "medicare", medicaid: "medicaid" };

function linesPage(body: Row, state: State): Result {
  const drugCode = str(body.drug) || state.drug!;
  const file = str(body.file) || state.file!;
  const drug = drugName(body) || drugCode;
  const hospital = str(body.display_name) || str(body.name) || file;
  const limit = obj(body.latest_limit);
  const awp = str(limit.limit_basis) === "awp";
  const all = list(body.lines);
  const kinds = obj(body.kinds);
  // Every line once: each kind's lines, except the pooled negotiated rollup, which repeats three plan groups.
  const total = Object.entries(kinds).filter(([kind]) => kind !== "negotiated").reduce((sum, [, v]) => sum + (num(obj(v).lines) ?? 0), 0);
  const groups = lineGroups.map(([key, label]) => {
    const members = all.filter((l) => key === "charge" ? l.kind === "cash" || l.kind === "gross" : l.kind === "negotiated" && l.plan_group === key);
    if (state.plan && key !== "charge" && groupPlan[key] !== state.plan) return { key, label, rows: [] as RatioRow[] };
    const rows = (state.order === "median" ? ordered(members, (l) => ratio(l.median_ratio), 1) : members).map((l): RatioRow => {
      const payer = str(l.payer), plan = str(l.plan);
      // Self-pay, Medigap and TRICARE lines are in no median: a grey mark of their own, never the plan-type shapes.
      const kind: RatioMark = l.kind === "cash" ? "cash" : l.kind === "gross" ? "gross" : key === "self_pay_supplemental" ? "apart" : planMark[groupPlan[key] as Exclude<Plan, "">] ?? "negotiated";
      const rowLabel = l.kind === "cash" ? "Cash price" : l.kind === "gross" ? "Gross charge"
        : payer && plan && plan.toLowerCase() !== payer.toLowerCase() ? `${payer} · ${plan}` : payer || plan || "Unnamed payer";
      const m = ratio(l.median_ratio), low = ratio(l.min_ratio), high = ratio(l.max_ratio), amounts = num(l.amounts);
      return { label: rowLabel, marks: m !== undefined ? [{ kind, value: m }] : [], value: times(m), count: amounts, awp,
        ...(low !== undefined && high !== undefined && high > low ? { range: [low, high] as [number, number] } : {}),
        tip: `${rowLabel}\n${times(m)} of the Medicare limit per billing unit${low !== undefined && high !== undefined && high > low ? ` (${times(low)}–${times(high)})` : ""}${amounts !== undefined ? `\n${count(amounts)} ${amounts === 1 ? "amount" : "amounts"}` : ""}${str(l.plan_type) ? `\nPlan type: ${words(str(l.plan_type))}` : ""}` };
    });
    return { key, label: `${label} · ${count(rows.length)}`, rows };
  }).filter((g) => g.rows.length);
  const payment = num(limit.payment_limit);
  const more = body.truncated === true ? html(`First ${count(all.length)} of ${count(total)} lines`) : undefined;
  const ledger = ratioLedger(groups, {
    name: `${drug} at ${hospital}: every payer line`, valueHead: "Median", wideLabels: true, more,
    legend: [...(state.plan ? [planMark[state.plan]] : ["other", "medicare", "medicaid"] as RatioMark[]), "cash", "gross",
      ...(groups.some((g) => g.key === "self_pay_supplemental") ? ["apart"] as RatioMark[] : [])], rangeNote: "Amounts the file lists for the line",
    caption: `One row per payer and plan. The bar spans every amount the file lists for that line; the mark is its median. ${html(caution.ratio)}`,
  });
  const scope = `${count(total || all.length)} lines${payment !== undefined ? ` · limit ${usd(payment)}${dosage(limit.dosage) ? ` per ${html(dosage(limit.dosage))}` : ""}` : ""} · ${a(`${api}/drug-prices/${drugCode}/${file}?format=csv`, "CSV")} · ${a(`${api}/drug-prices/${drugCode}/${file}`, "JSON")}`;
  const est = ratio(body.estimated_cost_ratio);
  const note = est !== undefined ? insight([`Estimated cost <b>${times(est)}</b> of the limit. Estimate, not an acquisition cost.`]) : "";
  return {
    status: 200, title: `${drug} at ${hospital} · ${title}`,
    content: `<div class="rr-view pricing-view"><p class="record-kind">${a(link(state, { drug: drugCode }), drug)} · ${a(link(state, { file }), hospital)}</p>
      <h1>${html(drug)} at ${html(hospital)}</h1>${note}
      ${filterRow(state, [[drugCode, `${drug} · ${drugCode}`]], [[file, hospital]], lineOrders)}
      ${section("Payer lines", scope, `${ledger || muted("No payer line of this plan type.")}${cautionLine(caution.bill)}${awp ? cautionLine(caution.awp) : ""}`, "lines")}</div>`,
  };
}

/** /discover/data?view=drug-prices[&drug=][&file=][&plan=][&amounts=][&county=][&order=][&rows=all] */
export async function drugPricesPage(db: CommonsDb, params: URLSearchParams, origin: string): Promise<Result> {
  let state: State;
  try {
    state = readState(params);
  } catch (error) {
    if (!(error instanceof QueryError)) throw error;
    return clear(error.message);
  }
  const path = state.drug && state.file ? `/drug-prices/${state.drug}/${state.file}`
    : state.drug ? `/drug-prices/${state.drug}` : state.file ? `/drug-prices?file=${state.file}` : "/drug-prices";
  const answer = await read(db, path, origin);
  if (answer.status === 404) {
    return clear(state.drug && state.file ? "This hospital file lists no ratio for this drug." : state.drug ? "This code is not in the drug set." : "This price file has no drug ratios.", 404);
  }
  if (answer.status === 400) return clear(str(answer.body.message) || "Invalid request.");
  if (answer.status !== 200) return notLoaded();
  const body = answer.body;
  if (state.drug && state.file) return linesPage(body, state);
  if (!hasPages(body)) return notLoaded();
  if (state.drug) return drugPage(body, state);
  if (state.file) return filePage(body, state);
  return overviewPage(body, state);
}

// ---- D6: the code panel (any system; never a CPT descriptor)

const systemLabels: Option[] = [
  ["HCPCS", "HCPCS"], ["CPT", "CPT"], ["NDC", "NDC"], ["MS-DRG", "MS-DRG"], ["APR-DRG", "APR-DRG"], ["ICD10CM", "ICD-10-CM"],
  ["ICD10PCS", "ICD-10-PCS"], ["APC", "APC"], ["HIPPS", "HIPPS"], ["TRIS-DRG", "TRICARE DRG"], ["CDT", "CDT"], ["RC", "Revenue code"],
];
/** Licensed vocabularies: the descriptor is never shown. Where the release carries the desk's own grouping, it is labelled as such. */
const licensors: Record<string, string> = { CPT: "AMA", CDT: "ADA", RC: "NUBC", "APR-DRG": "Solventum" };

function codeForm(system: string, code: string) {
  const known = systemLabels.some(([v]) => v === system) || !system ? systemLabels : [...systemLabels, [system, system] as Option];
  return `<form class="rr-form is-row" action="${base}" method="get"><input type="hidden" name="view" value="${codesView}">
    <label><span>System</span><select name="system">${known.map(([v, l]) => `<option value="${html(v)}"${v === system ? " selected" : ""}>${html(l)}</option>`).join("")}</select></label>
    <label><span>Code</span><input type="text" name="code" value="${html(code)}" maxlength="16" autocomplete="off" spellcheck="false"></label>
    <button class="button primary" type="submit">Apply</button></form>`;
}

function latestOf(record: Row) {
  const keys = Object.keys(record).sort();
  const key = keys.at(-1);
  return key ? { key, value: record[key] } : undefined;
}

function codePanel(system: string, code: string, body: Row) {
  const cells: string[] = [];
  const cell = (label: string, figure: string, note: string) => `<div><dt>${html(label)}</dt><dd>${figure}${note ? `<span>${note}</span>` : ""}</dd></div>`;
  const rbcs = obj(body.rbcs);
  if (str(rbcs.category)) cells.push(cell("Category", `<strong class="code-word">${html(str(rbcs.category))}</strong>`, html([str(rbcs.subcategory), str(rbcs.id) ? `RBCS ${str(rbcs.id)}` : ""].filter(Boolean).join(" · "))));
  const reported = Object.entries(obj(body.reported_as)).filter(([, v]) => typeof v === "number").sort(([, p], [, q]) => (q as number) - (p as number));
  if (num(body.files) !== undefined) {
    cells.push(cell("In price files", `<strong class="code-word">${count(num(body.files)!)}</strong>`,
      html([num(body.occurrence_rows) !== undefined ? `${count(num(body.occurrence_rows)!)} rows` : "", reported.length ? `reported as ${reported.map(([k, v]) => `${k} in ${count(v as number)}`).join(", ")}` : ""].filter(Boolean).join(" · "))));
  }
  // Descriptor: public text where the system's licence allows; never for CPT or other licensed vocabularies.
  const licensor = licensors[system];
  let descriptor = "";
  if (licensor) descriptor = `Not published: ${licensor} licence`;
  else if (str(body.descriptor)) descriptor = str(body.descriptor);
  else if (str(body.description)) descriptor = str(body.description);
  else if (system === "MS-DRG") { const v = latestOf(obj(body.versions)); descriptor = str(obj(v?.value).title); }
  const grouping = licensor && str(body.label) && str(body.label_source) === "The Valley Desk" ? `Grouping by The Valley Desk: ${str(body.label)}` : "";
  cells.push(cell("Descriptor", "", [descriptor || "No public descriptor in this release", grouping].filter(Boolean).map(html).join("</span><span>")));
  // HCPCS drug codes: the Part B payment limit by quarter and the quarters in effect (the D2 head is this panel).
  const limits = obj(body.asp_payment_limits);
  const quarters = Object.keys(limits).sort();
  if (quarters.length) {
    const series = quarters.map((q) => num(obj(limits[q]).limit) ?? null);
    const last = quarters.at(-1)!, value = num(obj(limits[last]).limit), unit = dosage(obj(limits[last]).dosage);
    const first = series.find((v) => v !== null);
    const c = value !== undefined ? changeFrom(value, first, quarterName(quarters[series.indexOf(first ?? null)] ?? "")) : undefined;
    cells.push(cell(`Medicare limit${unit ? ` per ${unit}` : ""}`, value !== undefined ? `<span class="band-figure"><strong>${usd(value)}</strong>${sparkline(series, `Part B payment limit by quarter, ${quarterName(quarters[0]!)}–${quarterName(last)}`)}</span>${c ? `<span class="band-change">${html(c)}</span>` : ""}` : "",
      html(value !== undefined ? `Part B payment limit, ${quarterName(last)}` : "No Part B limit this quarter")));
  }
  const inEffect = strings(body.in_effect_quarters);
  if (inEffect.length || quarters.length) {
    const keys = [...new Set([...quarters, ...inEffect])].sort();
    const on = new Set(inEffect);
    cells.push(cell("In effect", quarterStrip(keys.map((k) => ({ key: k, label: quarterName(k), inEffect: on.has(k), noLimit: quarters.length > 0 && !(k in limits) })), `${system} ${code}: quarters in effect`), ""));
  } else if (str(body.added)) {
    cells.push(cell("In effect", `<strong class="code-word">${html(str(body.added).slice(0, 4))}</strong>`, html(`added ${str(body.added)}${str(body.ended) ? `, ended ${str(body.ended)}` : ", in effect"}`)));
  }
  if (system === "MS-DRG") {
    const v = latestOf(obj(body.versions));
    const weight = num(obj(v?.value).weight);
    if (v && weight !== undefined) cells.push(cell("Relative weight", `<strong class="code-word">${weight.toFixed(4)}</strong>`, html(`version ${v.key}${str(obj(v.value).mdc) ? ` · MDC ${str(obj(v.value).mdc)}` : ""}`)));
  }
  return `<dl class="figure-band code-columns">${cells.join("")}</dl>`;
}

/** /discover/data?view=codes[&system=][&code=] */
export async function codePanelPage(db: CommonsDb, params: URLSearchParams, origin: string): Promise<Result> {
  const system = (params.get("system") || "").toUpperCase();
  const code = (params.get("code") || "").trim().toUpperCase();
  const heading = "Billing codes";
  if (!code) {
    return page(200, srTitle(heading), `${codeForm(system || "HCPCS", "")}${muted("One code at a time from the region's hospital price files: what it means where its licence allows, when it was in effect, and how many files list it. CPT descriptors belong to the AMA and are not published.")}`, heading);
  }
  if (!systemPattern.test(system) || !codePattern.test(code)) {
    return page(400, srTitle(heading), `${codeForm(system, code)}${muted("Choose a system and enter a code of letters, digits, dots or hyphens.")}`, heading);
  }
  const answer = await read(db, `/codes/${encodeURIComponent(system)}/${encodeURIComponent(code)}`, origin);
  if (answer.status === 400) return page(400, srTitle(heading), `${codeForm(system, code)}${muted(html(str(answer.body.message) || "Invalid code."))}`, heading);
  if (answer.status === 404) return page(404, `<p class="record-kind">${a(`${base}?view=${codesView}`, "All codes")}</p><h1 class="drug-title">${html(system)} <span>${html(code)}</span></h1>`, `${codeForm(system, code)}${muted(`No hospital price file in the region lists this code as ${html(system)}.${system === "HCPCS" && /^\d{4}[0-9A-Z]$/.test(code) ? ` It has the form of a CPT code: ${a(`${base}?view=${codesView}&system=CPT&code=${encodeURIComponent(code)}`, `CPT ${code}`)}.` : ""}`)}`, `${system} ${code}`);
  if (answer.status !== 200) return page(503, srTitle(heading), muted("Code meanings are not loaded right now. Try again shortly."), heading);
  const body = answer.body;
  const shownSystem = str(body.system) || system, shownCode = str(body.code) || code;
  const drugLink = shownSystem === "HCPCS" && Object.keys(obj(body.asp_payment_limits)).length
    ? insight([`${a(`${base}?view=${drugPricesView}&drug=${encodeURIComponent(shownCode)}`, "Hospital amounts against the limit")} (drug set only)`]) : "";
  return page(200, `<p class="record-kind">${a(`${base}?view=${codesView}`, "All codes")}</p><h1 class="drug-title">${html(systemLabels.find(([v]) => v === shownSystem)?.[1] ?? shownSystem)} <span>${html(shownCode)}</span></h1>`,
    `${codePanel(shownSystem, shownCode, body)}${drugLink}${codeForm(shownSystem, shownCode)}
     <p class="muted">${a(`${api}/codes/${encodeURIComponent(shownSystem)}/${encodeURIComponent(shownCode)}`, "JSON")}</p>`, `${shownSystem} ${shownCode}`);
}
