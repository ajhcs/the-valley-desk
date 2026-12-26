import type { CommonsDb } from "./commons";
import { countyFull, countyNames } from "./commons-query";
import { html } from "../ingest/public-directory-ui";

export const countyComparisonGroups = ["sex", "race", "age", "other"] as const;

/** Carry only the state read by the measure page. A county selection can
 * repeat. Keep both return addresses and the presence of from_explorer. */
export function measureAddress(params: URLSearchParams, changes: Record<string, string | null> = {}) {
  const next = new URLSearchParams();
  for (const key of ["measure", "comparison", "reference", "geo_type", "geo_id", "period", "fiscal_end_year",
    "facility_county", ...countyComparisonGroups, "sort", "from_explorer", "from_finances"]) {
    const value = Object.hasOwn(changes, key) ? changes[key] : params.get(key);
    if (value || key === "from_explorer" && value === "") next.set(key, value);
  }
  for (const county of params.getAll("county")) next.append("county", county);
  return next;
}

function measureLink(path: string, params: URLSearchParams, changes: Record<string, string | null>) {
  return html(path + "?" + measureAddress(params, changes));
}

/** Seek only the nine county geographies. A chart needs two reported point estimates with identical
 * period and strata. Prefer the broadest available coverage, then the most recent period label. */
export async function comparableCountyPeriod(db: CommonsDb, measure: string, params: URLSearchParams) {
  const counties = params.getAll("county");
  const codes = Object.entries(countyNames).filter(([, name]) => !counties.length || counties.includes(name)).map(([code]) => "county:" + code);
  if (codes.length < 2) return null;
  const period = params.get("period");
  const sql = `SELECT period, count(*) AS n FROM observations
    WHERE measure_id=? AND geo_id IN (${codes.map(() => "?").join(",")}) AND period<>''
    AND sex=? AND race=? AND age=? AND other=? AND suppressed=0 AND value IS NOT NULL
    ${period ? "AND period=?" : ""}
    GROUP BY period HAVING count(*)>=2 ORDER BY n DESC,period DESC LIMIT 1`;
  const { results } = await db.prepare(sql).bind(measure, ...codes, ...countyComparisonGroups.map((group) => params.get(group) || ""), ...(period ? [period] : [])).all<{ period: string; n: number }>();
  return results[0] ?? null;
}

export function measureViews(path: string, params: URLSearchParams, period: string | null, selected: boolean) {
  if (!period && !selected) return "";
  const overview = measureLink(path, params, { comparison: "observations", reference: null });
  const comparison = measureLink(path, params, { comparison: "counties", geo_type: "county", period });
  return `<nav class="measure-views" aria-label="Measure views"><a href="${overview}"${selected ? "" : ' aria-current="page"'}>Observations</a><a href="${comparison}"${selected ? ' aria-current="page"' : ""}>Compare counties</a></nav>`;
}

const displayValue = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 12 });
const displayDifference = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 12, signDisplay: "exceptZero" });

/** County differences from a reference county. `withheld` is the validity registry's reason when differences are not meaningful. */
export function countyComparison(path: string, params: URLSearchParams, rows: Record<string, unknown>[], unit: string, period: string | null, withheld?: string) {
  const selected = params.getAll("county");
  const counties = Object.entries(countyNames).filter(([, name]) => !selected.length || selected.includes(name));
  const places = counties.map(([code, name]) => {
    const row = rows.find((r) => r.county_fips === code);
    return { code, name, value: typeof row?.value === "number" && !row.suppressed ? row.value : null, suppressed: Boolean(row?.suppressed), marks: String(row?.marks || "") };
  });
  const reported = places.filter((p): p is typeof p & { value: number } => p.value !== null).sort((a, b) => a.name.localeCompare(b.name));
  if (!period || reported.length < 2) return '<p class="measure-empty" role="status">A county comparison needs two reported values for the same period and group. Change the filters to see another selection.</p>';
  if (withheld) return `<p class="measure-empty" role="status">County differences are not shown. ${html(withheld)}</p>`;
  const requested = params.get("reference");
  const chosen = reported.find((place) => place.code === requested);
  const reference = chosen ?? reported.find((place) => place.name === "Philadelphia") ?? reported[0]!;
  const referenceNote = requested && !chosen ? `<p class="muted">The requested reference is unavailable in this selection. Showing differences from ${html(countyFull(reference.code))}.</p>` : "";
  const magnitude = Math.max(...reported.map((p) => Math.abs(p.value - reference.value)));
  const deltaUnit = ["%", "percent", "percentage"].includes(unit.trim().toLowerCase()) ? "percentage points" : unit;
  const ranked = places.sort((a, b) => {
    if (a.value === b.value) return a.name.localeCompare(b.name);
    if (a.value === null) return 1;
    if (b.value === null) return -1;
    return b.value - a.value;
  });
  // A fixed readout width shared by every row keeps the zero point aligned. Ch units
  // follow the directory's tabular digits, including its grouping separators and sign.
  const longestDifference = Math.max(...reported.map((place) => displayDifference.format(place.value - reference.value).length));
  const readout = longestDifference <= 8 ? "short" : longestDifference <= 16 ? "medium" : "long";
  const series = ranked.map((place) => {
    const difference = place.value === null ? null : place.value - reference.value;
    const width = difference === null || magnitude === 0 ? 0 : Math.min(49, Math.abs(difference) / magnitude * 49);
    const mark = difference === null ? "" : difference === 0
      ? '<line x1="50" x2="50" y1="2" y2="8" class="measure-zero-mark"/>'
      : `<rect x="${difference < 0 ? 50 - width : 50}" y="2" width="${width}" height="6" class="measure-${difference < 0 ? "below" : "above"}"/>`;
    const missing = place.suppressed ? "Suppressed" : "No value";
    return `<tr${place.code === reference.code ? ' class="measure-reference"' : ""}><th scope="row">${html(countyFull(place.code))}${place.code === reference.code ? ' <span class="measure-reference-tag">Reference</span>' : ""}</th>
      <td class="measure-figure">${place.value === null ? missing : displayValue.format(place.value)}${place.marks ? `<br><small>${html(place.marks)}</small>` : ""}</td>
      <td><div class="measure-difference"><svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true" focusable="false"><line x1="50" x2="50" y1="0" y2="10"/>${mark}</svg><span>${difference === null ? "—" : displayDifference.format(difference)}</span></div></td></tr>`;
  }).join("");
  const state = new URLSearchParams(params);
  state.set("comparison", "counties");
  state.set("geo_type", "county");
  state.set("period", period);
  state.delete("page");
  state.delete("reference");
  const formFields = new Set(["measure", "comparison", "geo_type", "period", "county", "sort", ...countyComparisonGroups]);
  const inputs = Array.from(state).filter(([key]) => formFields.has(key)).map(([key, value]) => `<input type="hidden" name="${html(key)}" value="${html(value)}">`).join("");
  const scope = [period, ...countyComparisonGroups.map((key) => params.get(key)).filter(Boolean)].join(" · ");
  return `<section class="measure-benchmark" aria-labelledby="measure-benchmark-title">
    <header><div><h2 id="measure-benchmark-title">County differences</h2><p>${html(scope)} · ${reported.length} of ${places.length} counties reporting</p></div>
    <form method="get" action="${html(path)}">${inputs}<label>Reference county <select name="reference">${reported.map((p) => `<option value="${p.code}"${p.code === reference.code ? " selected" : ""}>${html(countyFull(p.code))}</option>`).join("")}</select></label><button type="submit" class="button">Compare</button></form></header>
    ${referenceNote}<table data-readout="${readout}"><thead><tr><th scope="col">County</th><th scope="col" class="measure-figure">Value${unit ? " (" + html(unit) + ")" : ""}</th><th scope="col">Difference from ${html(countyFull(reference.code))}${deltaUnit ? " (" + html(deltaUnit) + ")" : ""}</th></tr></thead><tbody>${series}</tbody></table></section>`;
}

/** The API caps downloads and can return only a lower bound on the total. */
export function measureDownloads(base: string, result: { total: number; total_is_lower_bound?: boolean; from: number; size: number }, shown: number, limit: number) {
  const large = result.total > limit || result.total_is_lower_bound;
  const apiQuery = base + (large ? `&size=${result.size}&from=${result.from}` : `&size=${limit}`);
  const link = html(apiQuery);
  const page = `<span class="measure-exports">${large ? "" : "Full selection · "}<a href="${link}&amp;format=csv">${large ? "Download this page as CSV" : "Download CSV"}</a> · <a href="${link}">${large ? "Page JSON" : "JSON"}</a></span>`;
  if (!large) return { apiQuery, downloads: page };
  const available = Math.max(result.total, shown ? result.from + shown : 0);
  const chunks = Array.from({ length: Math.ceil(available / limit) }, (_, i) => {
    const from = i * limit;
    const end = Math.min(from + limit, available);
    // Above the count threshold a full page doesn't prove the last row.
    const size = end - from;
    return `<a href="${html(base)}&amp;size=${size}&amp;from=${from}&amp;format=csv">Rows ${(from + 1).toLocaleString("en-US")}–${end.toLocaleString("en-US")}</a>`;
  });
  return { apiQuery, downloads: `${shown ? page : ""}<details class="measure-raw"><summary>${result.total_is_lower_bound ? "Available CSV parts" : "Full selection in " + chunks.length + " CSV parts"}</summary>
    <p>${chunks.join(" · ")}</p>${result.total_is_lower_bound ? "<p>The total is a lower bound. More rows may follow. Continue paging or narrow the filters to download a complete selection.</p>" : ""}</details>` };
}

export function explorerReturn(params: URLSearchParams) {
  const source = new URLSearchParams(params.get("from_explorer") || "");
  if (source.get("view") !== "explore") return "";
  const back = new URLSearchParams({ view: "explore" });
  for (const key of ["a", "b", "county", "right", "chart", "subject", "period", "full", "trend", "find"]) if (source.has(key)) back.set(key, source.get(key)!);
  return `<p class="measure-back"><a href="/discover/data?${html(back.toString())}">Back to the county explorer</a></p>`;
}
