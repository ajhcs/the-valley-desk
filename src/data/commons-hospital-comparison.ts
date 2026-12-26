import { copyRecordText, dateText, html } from "../ingest/public-directory-ui";
import { httpsUrl } from "../ingest/public-directory-data";
import { footnoteText } from "./hospital-quality-words";
import { unifiedReader } from "./commons-unified";
import { toCsv } from "./commons-query";
import type { CommonsDb } from "./commons";

const readmissionMeasures = [
  ["READM_30_AMI", "Heart attack"],
  ["READM_30_HF", "Heart failure"],
  ["READM_30_COPD", "COPD"],
  ["READM_30_PN", "Pneumonia"],
  ["READM_30_CABG", "Heart bypass surgery"],
  ["READM_30_HIP_KNEE", "Hip or knee replacement"],
] as const;

type Readmission = {
  dataset: string;
  source: string;
  measure: string;
  measure_id: string;
  geo_name: string | null;
  marks: string;
  other: string;
  low: number | null;
  high: number | null;
  revision: string;
  hospital: string;
  period: string;
  value: number | null;
  suppressed: number;
};

export async function hospitalReadmissions(db: CommonsDb, hospitals: [string, string], edition: string | null = null, revision: string | null = null) {
  // Read the current published collection and the same measure from each
  // reporting CCN. The observation key starts with (measure_id, geo_id).
  // D1 limits each GLOB pattern to 50 bytes. Match the indexed prefix and
  // release shape first, then validate the digits of the seven-byte suffix.
  const { results } = await db.prepare(`WITH latest AS (
      SELECT id,source_url,revision FROM datasets
      WHERE id GLOB 'regional:cms-hospital-readmissions-????-??'
        AND substr(id,-7) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
        ${edition === null ? "" : "AND id=?"}
        ${revision === null ? "" : "AND revision=?"}
        AND kind='observations' AND row_count>0 ORDER BY id DESC LIMIT 1
    )
    SELECT d.id dataset,d.source_url source,d.revision,m.source_field measure,m.id measure_id,
      g.name geo_name,o.marks,o.other,o.low,o.high,o.geo_id hospital,o.period,o.value,o.suppressed
    FROM latest d JOIN measures m ON m.dataset_id=d.id
    JOIN observations o ON o.measure_id=m.id LEFT JOIN geographies g ON g.id=o.geo_id
    WHERE m.unit IN ('%','percent') AND m.source_field IN (${readmissionMeasures.map(() => "?").join(",")})
      AND o.geo_id IN (?,?) AND o.sex='' AND o.race='' AND o.age=''
    ORDER BY o.period DESC`).bind(...(edition === null ? [] : [edition]), ...(revision === null ? [] : [revision]), ...readmissionMeasures.map(([code]) => code), ...hospitals).all<Readmission>();
  return results;
}

const range = (value: string) => {
  const [start, end] = value.split("/").map(dateText);
  return start && end ? `${start} – ${end}` : "";
};

const rate = (entry: Readmission | undefined) =>
  entry && !entry.suppressed && typeof entry.value === "number" && entry.value >= 0 && entry.value <= 100
    ? entry.value : undefined;

// Accept only the exact denominator note produced by the loader for this
// observation. Never infer a count from a rate or a CMS footnote.
function discharges(entry: Readmission | undefined) {
  if (!entry || rate(entry) === undefined) return null;
  const match = /^([1-9]\d{0,2}(?:,\d{3})*) eligible Medicare discharges$/.exec(entry.marks);
  if (!match) return null;
  const value = Number(match[1]!.replaceAll(",", ""));
  return Number.isSafeInteger(value) ? value : null;
}

function cmsRecord(entry: Readmission) {
  // The reviewed record is keyed by publisher edition, CCN, measure and dates.
  const id = ["hospital-quality", entry.dataset.slice("regional:".length), entry.hospital.slice("facility:".length),
    entry.measure, ...entry.period.split("/")].join(":");
  return "/api/data/v1/records?id=" + encodeURIComponent(id);
}

export const comparisonBar = (value: number, max: number) =>
  `<span class="hc-bar" aria-hidden="true"><span style="width:${(100 * value / max).toFixed(2)}%"></span></span>`;

export function readmissionComparison(readings: Readmission[], hospitals: [{ id: string; name: string }, { id: string; name: string }], filters = new URLSearchParams({ view: "compare" })) {
  const reading = (measure: string, hospital: string) => {
    const records = readings.filter(r => r.measure === measure && r.hospital === hospital);
    // A duplicate report for the latest period cannot be resolved by row order.
    return records[0] && records[0].period !== records[1]?.period ? records[0] : undefined;
  };
  const rows = readmissionMeasures.flatMap(([measure, label]) => {
    const cells = hospitals.map(({ id }) => reading(measure, id));
    if (!cells.some(Boolean)) return [];
    const values = cells.map(rate);
    const paired = values.every(v => v !== undefined) && cells[0]?.period === cells[1]?.period && !!range(cells[0]!.period);
    const entry = cells.find(cell => cell)!;
    const params = new URLSearchParams(filters);
    params.set("from", filters.get("view")!);
    params.set("view", "readmission-source");
    params.set("edition", entry.dataset);
    params.set("revision", entry.revision);
    params.set("measure_id", entry.measure_id);
    hospitals.forEach(({ id }, i) => {
      const suffix = i ? "b" : "a";
      params.set("hospital_" + suffix, id);
      if (cells[i]) params.set("period_" + suffix, cells[i]!.period);
    });
    return [{ measure, label, cells, values, paired, href: html("/discover/data?" + params), linkLabel: label === "COPD" ? label : label.toLowerCase() }];
  });
  const periods = [...new Set(rows.flatMap(row => row.cells.flatMap(cell => cell ? [range(cell.period)] : [])))];
  const commonPeriod = periods.length === 1 ? periods[0] : undefined;
  const hasPaired = rows.some(row => row.paired);
  const axis = Math.max(10, Math.ceil(Math.max(0, ...rows.flatMap(row => row.paired ? row.values.map(v => v!) : [])) / 10) * 10);
  const source = httpsUrl(readings[0]?.source);
  const credits = source ? `Source: <a href="${html(source)}">CMS Care Compare · Unplanned Hospital Visits</a>.` : "Source: CMS Care Compare.";
  return `<section class="hc-rates" aria-labelledby="hc-rates-h">
    <h3 id="hc-rates-h">30-day readmission rates</h3>
    ${rows.length ? `<p class="hc-context">Risk-standardized unplanned readmissions of Medicare patients.
      ${commonPeriod ? html(commonPeriod) + "." : ""} ${credits}</p>
      ${hasPaired ? `<p class="hc-context hc-scale"><b>0–${axis}% scale.</b> Bars compare the same measure and reporting period.</p>` : ""}
      <table class="hc-table">
        <thead><tr><th scope="col">Condition or procedure</th>${hospitals.map(h => `<th scope="col">${html(h.name)}</th>`).join("")}</tr></thead>
        <tbody>${rows.map(({ measure, label, cells, values, paired, href, linkLabel }) => `<tr id="hc-${measure}"><th scope="row">${label}</th>${cells.map((cell, index) => {
          const value = values[index];
          const count = discharges(cell);
          return `<td>${value === undefined ? `<span class="hc-absence">${cell?.suppressed ? "Suppressed by CMS" : "No rate reported"}</span>`
            : `<strong class="hc-rate-number">${value.toFixed(1)}%</strong>${paired ? comparisonBar(value, axis) : ""}`}
            ${count !== null ? `<span class="hc-period">${count.toLocaleString("en-US")} eligible discharges</span>` : ""}
            ${!commonPeriod && cell && range(cell.period) ? `<span class="hc-period">${html(range(cell.period))}</span>` : ""}</td>`;
        }).join("")}</tr>
          <tr><td colspan="3"><a href="${href}">Check ${cells.every(Boolean) ? "both" : "available"} ${linkLabel} source rows</a> · <a href="${href}&amp;format=csv">CSV<span class="sr-only"> for ${linkLabel}</span></a></td></tr>`).join("")}</tbody>
      </table>
      <p class="hc-context">The source links keep both hospital IDs, the CMS release and each reporting period. <a href="/discover/data?view=measures&amp;dataset=${encodeURIComponent(readings[0]!.dataset)}">All hospitals and readmission measures</a></p>`
      : `<p class="hc-context">No CMS condition-specific readmission rates were found for these reporting hospitals.</p>`}
  </section>`;
}

/** The source page and its download resolve the same rows, even for unequal reporting periods. */
export async function readmissionSourceView(db: CommonsDb, params: URLSearchParams, origin: string) {
  const ids: [string, string] = [params.get("hospital_a") ?? "", params.get("hospital_b") ?? ""];
  const edition = params.get("edition") ?? "";
  const title = "Readmission source rows";
  const missing = { status: 404, title, content: `<h1>${title}</h1><p>This selection is unavailable in the requested release. <a href="/discover/data?view=compare">Compare hospitals again</a>.</p>` };
  if (!ids.every(id => /^facility:[0-9A-Z]{6}$/.test(id)) || ids[0] === ids[1] || !/^regional:cms-hospital-readmissions-\d{4}-\d\d$/.test(edition)) return missing;
  const read = unifiedReader(db, origin);
  const [readings, cards] = await Promise.all([
    hospitalReadmissions(db, ids, edition, params.get("revision")),
    Promise.all(ids.map(id => read("/hospitals/" + encodeURIComponent(id)))),
  ]);
  if (cards.some(({ status, body }, i) => status !== 200 || body.id !== ids[i])) return missing;
  const names = new Map(cards.map(({ body }) => [String(body.id), String(body.name)]));
  const rows: (Readmission & { unit: string; footnote: string; directory_name: string })[] = [];
  for (const [i, id] of ids.entries()) {
    const period = params.get(i ? "period_b" : "period_a");
    const matches = readings.filter(r => r.hospital === id && r.measure_id === params.get("measure_id") && r.revision === params.get("revision"));
    if (period === null && !matches.length) continue;
    const selected = matches.filter(r => r.period === period);
    if (selected.length !== 1) return missing;
    const row = selected[0]!;
    // Only associate intervals and counts with disclosed rates in this comparison.
    // Preserve the reason code and the CMS footnote in both downloads.
    const shown = rate(row) === undefined ? { ...row, value: null, marks: "", low: null, high: null } : row;
    rows.push({ ...shown, directory_name: names.get(id)!, unit: "%", footnote: footnoteText(edition, row.other) ?? "" });
  }
  if (!rows.length) return missing;
  const first = rows[0]!;
  const label = readmissionMeasures.find(([code]) => code === first.measure)![1];
  const source = httpsUrl(first.source);
  const back = new URLSearchParams({ view: params.get("from") === "hospital-index" ? "hospital-index" : "compare", edition, revision: first.revision });
  for (const key of ["hospital_a", "hospital_b", "q", "county", "type", "has", "show", "sort"]) if (params.has(key)) back.set(key, params.get(key)!);
  const month = edition.slice(-7);
  const monthName = /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
    ? new Date(month + "-01T00:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
    : month;
  const csv = new URLSearchParams(params);
  csv.set("format", "csv");
  csv.delete("include_counts");
  const share = new URLSearchParams({ view: "readmission-source", from: "compare", edition, revision: first.revision, measure_id: first.measure_id });
  ids.forEach((id, index) => {
    const suffix = index ? "b" : "a";
    share.set("hospital_" + suffix, id);
    const reading = rows.find(r => r.hospital === id);
    if (reading) share.set("period_" + suffix, reading.period);
  });
  // Keep the original download byte-compatible for existing clients.
  const columns = ["dataset", "revision", "measure_id", "measure", "hospital", "geo_name", "period", "value", "unit", "suppressed", "low", "high", "marks", "other", "footnote", "source", "directory_name"];
  return {
    status: 200, title,
    csv: params.get("include_counts") === "1"
      ? toCsv(rows.map(r => ({ ...r, eligible_medicare_discharges: discharges(r) })), [...columns, "eligible_medicare_discharges"])
      : toCsv(rows, columns),
    content: `<div class="hc-reading">
      <p class="hc-tools"><a href="/discover/data?${html(back.toString())}#hc-${html(first.measure)}">Back to this comparison</a>
        ${copyRecordText(origin + "/discover/data?" + share, "Copy dated comparison link")}</p>
      <h1>${label} readmissions</h1>
      <p>30-day risk-standardized unplanned readmissions of Medicare patients. CMS Care Compare · ${html(monthName)} release.</p>
      <div class="hc-readings">
      ${ids.map(id => {
        const row = rows.find(r => r.hospital === id);
        return `<section><h2>${html(names.get(id)!)} · CCN ${html(id.slice(9))}</h2>
          ${row ? `<p class="hc-selection"><strong>${rate(row) === undefined ? row.suppressed ? "Suppressed by CMS" : "No rate reported" : rate(row)!.toFixed(1) + "%"}</strong>${html(range(row.period) || row.period)}</p>
          <p>${html(row.marks || "Eligible discharge count unavailable.")}${row.other ? " · CMS footnote " + html(row.other) + " " + html(row.footnote) : ""}</p>
          <p>${row.low != null && row.high != null ? "Interval " + row.low + "%–" + row.high + "%" : "No interval reported."}</p>
          ${row.geo_name && row.geo_name !== names.get(id) ? `<p>Data Commons name · ${html(row.geo_name)}</p>` : ""}
          <p><a href="/api/data/v1/provenance?${html(new URLSearchParams({ measure_id: row.measure_id, geo_id: id, period: row.period, other: row.other, release: row.dataset + "@" + row.revision }).toString())}">Trace this observation</a> · <a href="${cmsRecord(row)}">Current CMS record (JSON)</a></p>` : "<p>No source row in this release.</p>"}</section>`;
      }).join("")}
      </div>
      <p class="hc-tools"><a href="/discover/data?${html(csv.toString())}">Download selection CSV (${rows.length} ${rows.length === 1 ? "row" : "rows"})</a> <a href="/discover/data?${html(csv.toString())}&amp;include_counts=1">CSV with numeric discharge counts</a> <a href="/discover/data?measure=${encodeURIComponent(first.measure_id)}">All hospitals</a></p>
      <p>Discharges count eligible Medicare stays for this measure. The numeric count stays blank when the rate is withheld or the count cannot be verified. CMS adjusts the rate for risk, so multiplying it by discharges will not give the number of readmissions.</p>
      <p>Match hospitals by CMS Certification Number (CCN). The CSV uses a shared Data Commons name in <code>geo_name</code>. The current CMS record gives the name filed for this measure. Trace the observation to check the dated release. A dated link can expire if CMS data are replaced or withdrawn.</p>
      <p>${source ? `<a href="${html(source)}">CMS Unplanned Hospital Visits</a>` : "CMS Unplanned Hospital Visits"} · ${html(first.measure)}</p>
    </div>`,
  };
}
