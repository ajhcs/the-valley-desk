// Every loss as a row, in step with the drawing, and every return behind it.
import { h } from "../shared/page.js";
import { list, download, gap } from "../shared/evidence.js";
import { YEARS, lost, share, result, dated, part, record, pct } from "./data.js";

const NONE = gap("unreported", "no return held"), NO = gap("na", "no loss");
export function lossList({ D, state, out, ...o }) {
  const of = (f) => (x) => (x.none ? NONE : f(x)), inc = () => (out() ? "investment income left out" : "investment income counted");
  const columns = [
    { id: "name", head: "Hospital", value: (x) => x.h.name },
    { id: "end", head: "Year ended", unit: "date", value: (x) => (x.none ? `${x.year}-12-31` : x.e), show: (v, x) => (x.none ? String(x.year) : dated(v).replace(/^(\w{3})\w*/, "$1")) },
    { id: "loss", head: "Loss", unit: "$M", decimals: 1, value: of((x) => lost(x, out()) || NO), get means() { return `expenses above revenue, Form 990 Part I line 19, ${inc()}`; } },
    { id: "share", head: "Loss", unit: "%", get of() { return out() ? "of other revenue" : "of revenue"; }, decimals: 1, value: of((x) => (lost(x, out()) ? share(x, out()) : NO)), get means() { return `loss divided by revenue, ${inc()} in both`; } },
    { id: "revenue", head: "Revenue", unit: "$M", decimals: 1, value: of((x) => x.v.revenue), means: "Form 990 Part I line 12" },
    { id: "expenses", head: "Expenses", unit: "$M", decimals: 1, value: of((x) => x.v.expenses), means: "Form 990 Part I line 18" },
    { id: "invest", head: "Investment income", unit: "$M", decimals: 1, value: of((x) => x.v.invest), means: "Form 990 Part I line 10, with gains on sales" },
  ];
  const t = list({ name: "Returns", things: ["record", "records"], columns, sort: ["loss", "down"], needs: 720, search: (x) => [x.h.short, ...x.h.words, x.id], record: (x) => (x.none ? { facts: [["Filed by", x.h.filed], ["EIN", x.h.number]] } : { ids: [["IRS file", x.id], ["EIN", x.h.number]], facts: [["Filed by", x.h.filed], ["First day", dated(x.s)], ...(x.h.scope ? [["Covers", x.h.scope]] : []), ["Revenue less expenses", result(x, false), "$", 0]], links: [[x.url.endsWith(".zip") ? "IRS archive with the return" : "The return, an IRS data file (XML)", x.url], ...(x.first ? [["The other filing, an IRS data file", x.first.url]] : [])] }), ...o });
  const whole = () => [...D.returns, ...D.filers.flatMap((x) => x.missing)];
  t.whole = whole; t.scope = () => { const r = state.value.rows, [a, b] = r.split("-"), every = a === "all" || b === "all", y = /^20\d\d$/.test(a) ? +a : 0, e = /^\d{9}$/.test(a) ? a : ""; return { every, y, e, says: [every ? "" : "returns with a loss", y ? `years ended in ${y}` : "", e ? D.of(e).name : ""].filter(Boolean).join(", ") }; };
  t.fill = () => {
    const { every, y, e, says } = t.scope(), rows = whole().filter((x) => (every || (!x.none && lost(x, out()) > 0)) && (!y || x.year === y) && (!e || x.h.ein === e)), go = (text, rows) => h("button", { type: "button", class: "ev-act", onclick: () => state.set({ rows }) }, text);
    t.set({ columns: e ? columns.slice(1) : columns, rows, total: rows.length, chosen: state.value.pick || null, only: says ? { says, clear: () => state.set({ rows: y || e ? (every ? "all" : "") : "all" }) } : null, links: [e || (!every && !y) ? "" : every ? go("Only losses", y ? String(y) : "") : go("With returns that show no loss", `${y}-all`)].filter(Boolean) });
  };
  t.columns = columns; return t;
}
export function save({ D, state, out, table }) {
  const v = state.value, open = table.isOpen, rows = open ? table.rows : [...table.whole()].sort((a, b) => a.h.name.localeCompare(b.h.name) || a.year - b.year), of = (f) => (x) => (x.none ? NONE : f(x));
  const c = [{ id: "filed", head: "Filed by", value: (x) => x.h.filed }, { id: "ein", head: "EIN", value: (x) => x.h.number }, { id: "covers", head: "Covers", value: (x) => x.h.scope || "this filer" }, { id: "start", head: "First day", unit: "date", value: of((x) => x.s) }, { id: "months", head: "Months covered", unit: "months", value: of((x) => x.months) }, { id: "net", head: "Revenue less expenses", unit: "$", value: of((x) => x.v.surplus), means: "Part I line 19 as filed" }, { id: "file", head: "IRS file number", value: of((x) => `IRS ${x.id}`) }, { id: "link", head: "Return", value: of((x) => x.url) }];
  const pair = [v.filer, v.with], usd = (n) => `$${Math.round(n).toLocaleString("en-US")}`, theirs = (years, when) => { const p = part(D, pair, years, out()); return `${usd(p.sum)} of ${usd(p.all)} lost by all filers with a loss, ${pct(p.share)}, fiscal years ended in ${when}${p.each.filter((e) => e.none.length).map((e) => `; no return held from ${e.h.name} for ${e.none.join(", ")}`).join("")}`; };
  const from = Math.min(...pair.flatMap((e) => record(D.of(e), out()).bad.map((r) => r.year))), last = YEARS.at(-1);
  const main = table.columns.map((k) => (k.id === "end" ? { id: "end", head: "Last day", unit: "date", value: of((x) => x.e) } : k.unit === "$M" ? { id: k.id, head: k.head, unit: "$", value: k.value, means: k.means } : { id: k.id, head: k.id === "share" ? "Loss, share of revenue" : k.head, unit: k.unit, value: k.value, means: k.means }));
  main.splice(1, 0, { id: "chosen", head: "One of the two chosen hospitals", value: (x) => (x.h.ein === v.filer ? "first" : x.h.ein === v.with ? "second" : "no") }, { id: "year", head: "Year the return ended in", value: (x) => x.year });
  download({ file: `hospital-losses-form-990${v.year ? `-${v.year}` : ""}`, what: `Losses on the Form 990 returns of ${D.filers.length} Delaware Valley hospital filers`, choices: { Hospitals: `${D.of(v.filer).name} and ${D.of(v.with).name}, marked in the column “One of the two chosen hospitals”`, "Their part of the losses": theirs([+(v.year || last)], v.year || last), ...(from < last ? { "Their part since their first loss": theirs(YEARS.filter((y) => y >= from), `${from} to ${last}`) } : {}), "Year on the page": v.year || "all", "Investment income": out() ? "left out" : "counted" }, shown: open ? `${table.scope().says || "every return, and each year without one"}: ${table.says}` : "every return, and each year without one", dates: `fiscal years ended in ${YEARS[0]} to ${YEARS.at(-1)}`,
    definitions: ["Dollars as filed, of each year, not adjusted for prices", "Loss is expenses above revenue; investment income left out means Part I line 10 is taken from revenue", "Losses added up are not net of other filers’ surpluses", "A period filed twice is given once, using the replacement or amendment", "The University of Pennsylvania’s return covers the whole university; Tower Health’s covers its hospitals in the nine counties, and Reading Hospital files its own", `Not in this file: ${D.left.map((x) => `${x.filed} (${x.why.replace(/^./, (c) => c.toLowerCase())})`).join("; ")}; and Tower Health’s returns before fiscal 2018, when it had no hospital here`], source: ["IRS Form 990 returns", "https://www.irs.gov/charities-non-profits/form-990-series-downloads"], columns: [...main, ...c], rows });
}
