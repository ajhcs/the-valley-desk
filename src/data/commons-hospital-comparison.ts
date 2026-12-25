import { dateText, html } from "../ingest/public-directory-ui";
import { httpsUrl } from "../ingest/public-directory-data";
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
  hospital: string;
  period: string;
  value: number | null;
  suppressed: number;
};

export async function hospitalReadmissions(db: CommonsDb, hospitals: [string, string]) {
  // Read the current published collection and the same measure from each
  // reporting CCN. The observation key starts with (measure_id, geo_id).
  // D1 limits each GLOB pattern to 50 bytes. Match the indexed prefix and
  // release shape first, then validate the digits of the seven-byte suffix.
  const { results } = await db.prepare(`WITH latest AS (
      SELECT id,source_url FROM datasets
      WHERE id GLOB 'regional:cms-hospital-readmissions-????-??'
        AND substr(id,-7) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
        AND kind='observations' AND row_count>0 ORDER BY id DESC LIMIT 1
    )
    SELECT d.id dataset,d.source_url source,m.source_field measure,o.geo_id hospital,o.period,o.value,o.suppressed
    FROM latest d JOIN measures m ON m.dataset_id=d.id
    JOIN observations o ON o.measure_id=m.id
    WHERE m.unit IN ('%','percent') AND m.source_field IN (${readmissionMeasures.map(() => "?").join(",")})
      AND o.geo_id IN (?,?) AND o.sex='' AND o.race='' AND o.age=''
    ORDER BY o.period DESC`).bind(...readmissionMeasures.map(([code]) => code), ...hospitals).all<Readmission>();
  return results;
}

const range = (value: string) => {
  const [start, end] = value.split("/").map(dateText);
  return start && end ? `${start} – ${end}` : "";
};

const rate = (entry: Readmission | undefined) =>
  entry && !entry.suppressed && typeof entry.value === "number" && entry.value >= 0 && entry.value <= 100
    ? entry.value : undefined;

export const comparisonBar = (value: number, max: number) =>
  `<span class="hc-bar" aria-hidden="true"><span style="width:${(100 * value / max).toFixed(2)}%"></span></span>`;

export function readmissionComparison(readings: Readmission[], hospitals: [{ id: string; name: string }, { id: string; name: string }]) {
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
    return [{ label, cells, values, paired }];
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
        <tbody>${rows.map(({ label, cells, values, paired }) => `<tr><th scope="row">${label}</th>${cells.map((cell, index) => {
          const value = values[index];
          return `<td>${value === undefined ? `<span class="hc-absence">${cell?.suppressed ? "Suppressed by CMS" : "No rate reported"}</span>`
            : `<strong class="hc-rate-number">${value.toFixed(1)}%</strong>${paired ? comparisonBar(value, axis) : ""}`}
            ${!commonPeriod && cell && range(cell.period) ? `<span class="hc-period">${html(range(cell.period))}</span>` : ""}</td>`;
        }).join("")}</tr>`).join("")}</tbody>
      </table>
      <p class="hc-context"><a href="/discover/data?view=measures&amp;dataset=${encodeURIComponent(readings[0]!.dataset)}">Explore the readmissions dataset</a></p>`
      : `<p class="hc-context">No CMS condition-specific readmission rates were found for these reporting hospitals.</p>`}
  </section>`;
}
