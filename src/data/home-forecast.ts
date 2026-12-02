// The two county series in DVRPC's adopted 2050 forecast, published in five-year steps.
import type { CommonsDb } from "./commons";
import { compact } from "./commons-charts";
import { countyNames } from "./commons-query";
import { httpsUrl } from "../ingest/public-directory-data";
import { icon } from "../ingest/public-directory-icons";
import { dataCommonsPath } from "../ingest/public-directory-research";
import { count, html } from "../ingest/public-directory-ui";

const dataset = "dvrpc-2050-population-employment-forecasts";
const measures = ["population", "households"] as const;
type Measure = (typeof measures)[number];
const years = [2020, 2025, 2030, 2035, 2040, 2045, 2050];
const label = { population: "Population", households: "Households" };
const units = { population: "people", households: "households" };
type Row = { measure: Measure; county: string; period: string; value: number | null; notice: string; source_url: string };

export async function forecastRevision(db: CommonsDb) {
  const { results } = await db.prepare("SELECT revision FROM datasets WHERE id=?").bind("regional:" + dataset).all<{ revision: string }>();
  return results[0]?.revision ?? "absent";
}

function series(measure: Measure, county: string, rows: Row[]) {
  const points = years.map(year => rows.find(r => Number(r.period) === year)?.value ?? null);
  const values = points.filter((value): value is number => value !== null && Number.isFinite(value));
  if (values.length < 2) return null;
  const low = Math.min(...values), high = Math.max(...values);
  // Two equal intervals with round labels. Keep a visible range even for a flat series.
  const step = Math.max(1, (high - low || high / 10) / 2);
  const magnitude = 10 ** Math.floor(Math.log10(step));
  const interval = [1, 2, 2.5, 5, 10].map(factor => factor * magnitude).find(size => size >= step)!;
  const floor = Math.floor(low / interval) * interval;
  const ceiling = Math.max(floor + interval * 2, Math.ceil(high / interval) * interval);
  const levels = [ceiling, (ceiling + floor) / 2, floor].map(v => compact(v));
  const y = points.map(v => v === null ? null : Math.round((ceiling - v) / (ceiling - floor) * 1000) / 10);
  const line = y.map((at, i) => at === null ? "" : `${i && y[i - 1] !== null ? "L" : "M"}${50 + i * 100},${at}`).join("");
  const first = y.findIndex(at => at !== null);
  const last = y.reduce<number>((end, at, i) => at === null ? end : i, first);
  const area = line.includes("M", 1) ? "" : `${line}V100H${50 + first * 100}Z`;
  const href = dataCommonsPath + "?" + new URLSearchParams({ measure: dataset + "/" + measure, geo_type: "county", geo_id: "county:" + county });
  return { measure, county, href, levels, y, line, area, values: points.map(v => v === null ? null : count(v)), last };
}

export async function renderHomeForecast(db: CommonsDb) {
  const ids = measures.map(measure => dataset + "/" + measure);
  const maximumRows = years.length * measures.length * Object.keys(countyNames).length;
  const { results } = await db.prepare(
    `SELECT substr(o.measure_id,instr(o.measure_id,'/')+1) AS measure,o.county_fips AS county,o.period,
      CASE WHEN o.suppressed=0 AND typeof(o.value) IN ('integer','real') AND o.value>=0 THEN o.value END AS value,d.notice,d.source_url
      FROM observations o JOIN measures m ON m.id=o.measure_id JOIN datasets d ON d.id=m.dataset_id
      WHERE d.id=? AND o.measure_id IN (?,?) AND o.geo_id='county:'||o.county_fips
      AND o.sex='' AND o.age='' AND o.race='' AND o.other='' AND o.period IN (${years.map(() => "?").join(",")}) LIMIT ?`,
  ).bind("regional:" + dataset, ...ids, ...years.map(String), maximumRows + 1).all<Row>();
  if (!results.length || results.length > maximumRows) return "";
  const source = httpsUrl(results[0]!.source_url);
  if (!source || !results[0]!.notice) return "";
  const frames = Object.keys(countyNames).flatMap(county => measures.flatMap(measure => {
    const frame = series(measure, county, results.filter(row => row.county === county && row.measure === measure));
    return frame ? [frame] : [];
  }));
  const current = frames.find(s => s.county === "42101" && s.measure === "population") ?? frames[0];
  if (!current) return "";
  const { county, measure, levels, last } = current;
  const location = countyNames[county]!;
  const counties = [...new Set(frames.map(frame => frame.county))].sort((a, b) => countyNames[a]!.localeCompare(countyNames[b]!));
  return `<section class="home-forecast" aria-labelledby="forecast-title" data-forecast="${html(JSON.stringify(frames))}">
    <header class="forecast-head"><h2 id="forecast-title">County forecasts</h2>
      <span class="forecast-location">${icon("place")}<span data-location>${html(location)} County</span><select aria-label="Forecast county" hidden>${counties.map(fips => `<option value="${fips}"${fips === county ? " selected" : ""}>${html(countyNames[fips]!)} County</option>`).join("")}</select></span>
    </header>
    <div class="forecast-metric" role="group" aria-label="Forecast measure">${measures.map(key => {
      const frame = frames.find(item => item.county === county && item.measure === key);
      return `<a data-measure="${key}"${frame ? ` href="${html(frame.href)}"` : " hidden"}${key === measure ? ' aria-current="true"' : ""}>${label[key]}</a>`;
    }).join("")}</div>
    <p class="forecast-readout" aria-live="polite" aria-atomic="true"><strong data-value>${current.values[last]}</strong> <span data-context>${units[measure]} projected for ${years[last]}</span></p>
    <div class="forecast-plot" role="group" aria-label="Forecast by year">
      <div class="forecast-axis" aria-hidden="true">${levels.map(tick => `<span>${tick}</span>`).join("")}</div>
      <div class="forecast-graph">
        <svg aria-hidden="true" viewBox="0 0 700 100" preserveAspectRatio="none">
          <path class="forecast-area" d="${current.area}"/><path class="forecast-line" d="${current.line}"/>
        </svg>
        <div class="forecast-years">${years.map((year, i) => {
          const value = current.values[i];
          return `<a data-year="${year}" href="${html(current.href)}&amp;period=${year}" style="--level:${current.y[i] ?? 100}%" aria-label="${year}, ${value === null ? "no value reported" : value + " " + units[measure]}"${current.y[i] === null ? ' data-missing' : ""}${i === last ? ' aria-current="true"' : ""}><i aria-hidden="true"></i><span>${year}</span></a>`;
        }).join("")}</div>
      </div>
    </div>
    <div class="forecast-foot"><a class="forecast-source" href="${html(source)}" rel="noreferrer">${html(results[0]!.notice)}</a>
      <a class="forecast-open" href="${html(current.href)}">Explore this series ${icon("arrow")}</a></div>
  </section>`;
}
