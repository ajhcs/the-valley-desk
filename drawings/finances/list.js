// Every return as a row, in step with the drawing: totals, the gap, what changed, and in each record every part of both sheets with its change.
import { h } from "../shared/page.js";
import { list, download, gap, figure } from "../shared/evidence.js";
import { VIEWS, dated, full, change, share, flags, filingSources, owed } from "./returns.js";

const NONE = gap("unreported", "no return"), LINES = gap("unreported", "not in our collection"), FIRST = gap("na", "no earlier return"), MARK = gap("unreported", "not recorded");
const of = (get) => (x) => (x.r ? get(x.r, x) : NONE);
const COLUMNS = [
  { id: "end", head: "Year ended", unit: "date", value: (x) => (x.r ? x.r.e : `${x.year}-12-31`), show: (v, x) => (x.r ? dated(v).replace(/^(\w{3})\w*/, "$1") : x.label) },
  { id: "result", head: "Revenue less expenses", unit: "$M", decimals: 1, value: of((r) => r.money.a - r.money.b), means: "Form 990 Part I line 19, the total result of all activities; not operating result or cash flow" },
  { id: "pct", head: "Share of revenue", unit: "%", decimals: 1, value: of((r) => (r.money.a > 0 ? (r.money.a - r.money.b) / r.money.a * 100 : gap("na", "revenue not above zero"))), means: "revenue less expenses, divided by revenue" },
  { id: "revenue", head: "Revenue", unit: "$M", decimals: 1, value: of((r) => r.money.a), means: "Form 990 Part I line 12" },
  { id: "expenses", head: "Expenses", unit: "$M", decimals: 1, value: of((r) => r.money.b), means: "Form 990 Part I line 18" },
  { id: "net", head: "Net assets", unit: "$M", decimals: 1, value: of((r) => r.balance.a - r.balance.b), means: "Form 990 Part I line 22, assets less debts on the last day" },
  { id: "owed", head: "Owed per $100 owned", unit: "$", decimals: 2, value: of((r) => owed(r)?.all ?? gap("na", "nothing owned")), means: "Form 990 Part X line 26 divided by line 16, times 100", record: true },
  { id: "borrowed", head: "Of it, bonds and loans", unit: "$", decimals: 2, value: of((r) => (r.balance.wholeB ? LINES : owed(r)?.borrowed ?? gap("na", "nothing owned"))), means: "Part X lines 20 and 22 to 24, divided by line 16, times 100", record: true },
  { id: "flags", head: "Return", value: of((r) => flags(r).join(", ") || "one return, 12 months"), record: true },
];

const THINGS = ["return", "returns"]; // a row for a stretch with no return is counted, and said to be
export function returnList({ ref, ...o }) {
  const t = list({ name: "Returns", things: THINGS, columns: COLUMNS, sort: ["end", "down"], keep: true, search: (x) => (x.r ? [dated(x.r.e), x.r.id, ...x.r.others.map((o) => o.id), ...flags(x.r)] : ["no return missing"]), record: (x) => record(x, ref), ...o });
  t.rowsFor = (hosp) => ((THINGS[1] = hosp.missing.length ? "returns and gaps" : "returns"), [...hosp.list.map((r) => ({ id: r.key, r })), ...hosp.missing.map((m) => ({ id: `none${m.year}`, year: m.year, months: m.months, label: m.label, span: m.span }))]);
  return t;
}
/** Where a return does not open with what the last one closed with. */
const reopened = (r) => ["a", "b"].filter((s) => Math.abs(r.reopens?.[s] ?? 0) >= 1000).map((s) => [`${s === "a" ? "Assets" : "Debts"} on the first day`, `${full(r.opened[s])}, ${change(r.reopens[s])} from the last return`]);
/** One return: its numbers, where it is, and both pairs of sheets line by line against the return it is compared with. */
function record({ r, months, span }, ref) {
  if (!r) return { facts: [["Without a return", `${months} months, ${span}`]] }; const f = ref(r);
  const rows = Object.values(VIEWS).flatMap((V) => { const v = V === VIEWS.money ? "money" : "balance", x = r[v], y = f?.[v]; return ["A", "B"].flatMap((s) => { const parts = x[`whole${s}`] ? [] : x[s], tot = s === "A" ? x.a : x.b, was = y && (s === "A" ? y.a : y.b); return [...parts.map((p) => { const q = y && !y[`whole${s}`] ? y[s].find((n) => n.id === p.id) : null; return [p.name, p.unknown && p.id === "services" ? LINES.word : full(p.v), !q || q.unknown || p.unknown ? "" : change(p.v - q.v)]; }), [V[s].name, full(tot), f ? change(tot - was) : "", true]]; }).concat([[V.gap.net, full(x.a - x.b), f ? change(x.a - x.b - (y.a - y.b)) : "", true]]); });
  if (r.scan24) rows.push(...r.scan24.map(({ n, name, v }) => [`Part IX ${n} · ${name}`, full(v), ""]));
  return { ids: [["IRS file", r.id]], facts: [["First day", dated(r.s)], ...reopened(r), ["Amended", r.marked === 1 ? "marked amended" : r.marked === 0 ? "not marked" : MARK], ...(r.unordered ? [["Filing order", `Unknown, ${r.choice}`]] : []), ...filingSources(r).slice(1).map(({ label, totals }) => [label, totals]), ...(f?.unordered ? [["Comparison", `${dated(f.e)}, ${f.choice}, filing order unknown`]] : []), ...(f ? [] : [["Change", FIRST]])],
    more: h("table", { class: "parts" }, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Part"), h("th", { scope: "col" }, "Dollars"), h("th", { scope: "col" }, f ? `From ${dated(f.e).replace(/^(\w{3})\w*/, "$1")}` : ""))), h("tbody", {}, rows.map(([n, v, d, b]) => h("tr", { class: b ? "sum" : null }, h("th", { scope: "row" }, n), h("td", {}, v), h("td", {}, d))))),
    links: filingSources(r).map(({ label, url }) => [label, url]) };
}

export function saveReturns(cur, table) {
  download(returnFile(cur, table));
}

/** One row per period, including links to the other filings for the same period. */
export function returnFile(cur, table) {
  const { hosp } = cur, w = hosp.who, cols = [], money = (id, head, value, means) => cols.push({ id, head, unit: "$", value: of(value), means });
  cols.push({ id: "start", head: "First day", unit: "date", value: of((r) => r.s) }, { id: "end", head: "Last day", unit: "date", value: (x) => (x.r ? x.r.e : gap("unreported", `no return for ${x.span}`)) }, { id: "file", head: "IRS file number", value: of((r) => `IRS ${r.id}`) });
  for (const [v, V] of Object.entries(VIEWS)) {
    for (const s of ["A", "B"]) {
      money(`${v}${s}`, V[s].name, (r) => (s === "A" ? r[v].a : r[v].b), `${V[s].name}, total`);
      V[s].parts.forEach((p, j) => {
        money(p.id, `${V[s].name}: ${p.name}`, (r) => (r[v][`whole${s}`] || r[v][s][j].unknown ? LINES : r[v][s][j].v), `Form 990 ${V[s].of}${p.line ? ` line ${p.line}` : p.lines.length ? ` lines ${p.lines.map((l) => l.n).join(", ")}` : ""}`);
        for (const l of p.lines) if (hosp.list.some((r) => r[v][s][j].lines.some((n) => n.n === l.n))) money(`${v}${s}${l.n}`, `${V[s].of} line ${l.n}, ${l.name}`, (r) => (r[v][`whole${s}`] || r[v][s][j].unknown || r[v][s][j].noDetail ? LINES : r[v][s][j].lines.find((n) => n.n === l.n)?.v ?? 0));
      });
    }
    money(`${v}gap`, V.gap.net, (r) => r[v].a - r[v].b, v === "money" ? "Part I line 19, the total Form 990 result; not operating result or cash flow" : "Part I line 22, assets less debts");
  }
  for (const [s, n] of [["a", "Assets"], ["b", "Debts"]]) money(`open${s}`, `${n} on the first day`, (r) => r.opened[s] ?? LINES, `Part I line ${s === "a" ? 20 : 21}, beginning of year`), money(`reopen${s}`, `${n} on the first day less the last return’s last day`, (r) => { const l = hosp.list, j = l.indexOf(r), was = l[j - 1]; return !was ? FIRST : hosp.missing.some((m) => m.before === r) ? gap("na", "no return just before") : r.opened[s] === undefined ? LINES : r.opened[s] - was.balance[s]; }, "not zero where the next return opens at another amount");
  for (const [k, n, m] of [["all", "Owed per $100 owned", "Part X line 26 divided by line 16, times 100"], ["borrowed", "Bonds and loans per $100 owned", "Part X lines 20 and 22 to 24, divided by line 16, times 100"]]) cols.push({ id: `per${k}`, head: n, unit: "$", decimals: 2, value: of((r) => (k !== "all" && r.balance.wholeB ? LINES : owed(r)?.[k] ?? gap("na", "nothing owned"))), means: m });
  if (hosp.list.some((r) => r.id.startsWith("pdf-"))) {
    money("other-including-services", "Other expenses including outside services",
      (r) => Number.isFinite(r.v.othexp) && Number.isFinite(r.v.fund) ? r.v.othexp + r.v.fund : LINES,
      "Part I lines 16a and 17 combined. Includes outside services that cannot be split out on the scans.");
  }
  const line24 = (r, n) => (r.scan24 ?? (r.money.B.some((p) => p.unknown) ? [] : r.rest)).find((x) => x.n === n);
  const absent = (r, n) => n === "24f" && r.s >= "2011" ? gap("na", "not on this form") : r.money.B.some((p) => p.unknown) ? LINES : gap("unreported", "no amount reported");
  for (const n of ["24a", "24b", "24c", "24d", "24e", "24f"]) {
    if (!hosp.list.some((r) => line24(r, n))) continue;
    money(n, `Part IX line ${n}`, (r) => line24(r, n)?.v ?? absent(r, n), n > "24d" ? "the rest of line 24, or an amount the filer named" : "an amount the filer named in its own words; the next column has them");
    if (n <= "24e") cols.push({ id: `${n}w`, head: n === "24e" ? "Part IX line 24e, expense name before 2011 or all other expenses" : `Part IX line ${n}, as named on the return`, value: of((r) => line24(r, n)?.name ?? absent(r, n)) });
  }
  cols.push({ id: "pct", head: "Revenue less expenses, share of revenue", unit: "%", value: of((r) => (r.money.a > 0 ? (r.money.a - r.money.b) / r.money.a * 100 : gap("na", "revenue not above zero"))) }, { id: "months", head: "Months covered", unit: "months", value: of((r) => r.months) }, { id: "times", head: "Times filed", value: of((r) => r.others.length + 1) }, { id: "marked", head: "Marked amended", value: of((r) => (r.marked === 1 ? "yes" : r.marked === 0 ? "no" : MARK)) }, { id: "link", head: "Return", value: of((r) => r.url) });
  if (hosp.list.some((r) => r.others.length)) cols.push(
    { id: "filing", head: "Filing details", value: of((r) => flags(r).join(", ") || "one return") },
    { id: "others", head: "Other IRS files for this period", value: of((r) => filingSources(r).slice(1).map(({ label, totals, url }) => `${label}, ${totals}, ${url}`).join(" | ") || gap("na", "no other return")) },
  );
  const l = hosp.list, rows = table.isOpen ? table.rows : [...table.rowsFor(hosp)].sort((a, b) => (a.r?.e ?? `${a.year}-12`).localeCompare(b.r?.e ?? `${b.year}-12`));
  return { file: `form-990-${hosp.ein}`, what: `Form 990 returns filed by ${w.filer}, EIN ${w.ein}, for ${hosp.name}`, choices: { Hospital: hosp.name, Scope: w.scope, "Return on the page": `${dated(cur.r.s)} to ${dated(cur.r.e)}`, Sheets: VIEWS[cur.view].name, ...(cur.per ? { "Shown as": "owed per $100 owned" } : {}), ...(cur.on ? { "Compared with": cur.against === "before" ? "the return before" : cur.against } : {}) }, shown: `${rows.length} rows, one per period or missing year`, dates: `${dated(l[0].s)} to ${dated(l.at(-1).e)}`,
    definitions: ["Dollars as filed, of that year, not adjusted for prices", "For lines 24a to 24f, zero means the filer reported zero. Elsewhere a blank line may count as zero.", "Expense names and amendment marks come from each return’s own file", ...(hosp.list.some((r) => r.scan24) ? ["For scanned returns, we collected Part I totals and took Part IX lines 24a through 24e from page 10, column A. Other detail is unavailable. Line 24e is “All other expenses” on these forms."] : [])], source: ["IRS Form 990 returns", "https://www.irs.gov/charities-non-profits/form-990-series-downloads"], columns: cols, rows };
}
