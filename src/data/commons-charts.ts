// Server-drawn charts for the data commons. Each returns an SVG (or a small HTML block around one)
// that reads without scripts; `public/directory-charts.js` adds the hover readout. Colours come
// from the `--viz-*` tokens in directory.css. Every chart is paired with a table by its caller.
import { countyGeometry, countyViewBox } from "../ingest/public-directory-counties";
import { html } from "../ingest/public-directory-ui";
import { countyFull } from "./commons-query";

const trim = (text: string) => text.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");

/** A short figure for labels and ticks: $3.86B, 142K, 38.6. Tables keep the full number. */
export function compact(value: number, unit = ""): string {
  const size = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  const lead = sign + (unit === "USD" ? "$" : "");
  const short = (n: number, suffix: string) => lead + trim(n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)) + suffix;
  if (size >= 1e9) return short(size / 1e9, "B");
  if (size >= 1e6) return short(size / 1e6, "M");
  if (size >= 1e4) return short(size / 1e3, "K");
  if (size >= 1000) return lead + Math.round(size).toLocaleString("en-US");
  return lead + trim(size.toFixed(size >= 100 ? 0 : size >= 10 ? 1 : 2));
}

/** Round axis values that cover [min, max], about `count` of them. */
export function ticks(min: number, max: number, count = 4): number[] {
  if (!(max > min)) return [min];
  const raw = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12)));
  return out;
}

const n = (v: number) => String(Math.round(v * 10) / 10);
const chars = (text: string, each = 6.1) => text.length * each;
const clip = (text: string, room: number, each = 6.1) => {
  const most = Math.max(4, Math.floor(room / each));
  return text.length > most ? text.slice(0, most - 1).trimEnd() + "…" : text;
};

/** A horizontal bar from the baseline to its value: square at the baseline, rounded at the data end. */
function barPath(from: number, to: number, y: number, height: number) {
  const width = Math.abs(to - from);
  if (width < 1) return `M${n(from - .5)},${n(y)}h1v${n(height)}h-1Z`;
  const r = Math.min(4, width, height / 2);
  const d = to > from ? 1 : -1;
  return `M${n(from)},${n(y)}H${n(to - d * r)}Q${n(to)},${n(y)} ${n(to)},${n(y + r)}V${n(y + height - r)}Q${n(to)},${n(y + height)} ${n(to - d * r)},${n(y + height)}H${n(from)}Z`;
}

/** The house chart wrapper: figure.viz.viz-{kind} around the drawing, with its caption (trusted HTML) when given. */
export const figure = (kind: string, body: string, caption: string) =>
  `<figure class="viz viz-${kind}">${body}${caption ? `<figcaption>${caption}</figcaption>` : ""}</figure>`;

export type Bar = { label: string; value: number; low?: number | null; high?: number | null; href?: string; note?: string };

/** One bar per row around a zero baseline, value at the tip, with the publisher's interval when it gives one. */
export function rankedBars(bars: Bar[], options: { unit?: string; format?: (v: number) => string; caption?: string; name: string }) {
  const rows = bars.filter((b) => Number.isFinite(b.value)).slice(0, 40);
  if (rows.length < 2) return "";
  const unit = options.unit ?? "";
  const format = options.format ?? ((v: number) => compact(v, unit));
  const lower = Math.min(0, ...rows.map((b) => Math.min(b.value, typeof b.low === "number" ? b.low : 0)));
  const upper = Math.max(0, ...rows.map((b) => Math.max(b.value, typeof b.high === "number" ? b.high : 0)));
  if (lower === upper) return "";
  const width = 680, rowHeight = 28, barHeight = 14, gap = 7, top = 4;
  const values = rows.map((b) => format(b.value));
  const gutter = (negative: boolean) => Math.max(10, ...rows.map((b, i) => (b.value < 0) === negative ? chars(values[i]!, 6.6) + gap + 6 : 0));
  const leftGutter = lower < 0 ? gutter(true) : 0, rightGutter = gutter(false);
  const labelWidth = Math.min(Math.max(...rows.map((b) => chars(b.label, 6.4))) + 22, 300, width - leftGutter - rightGutter - 160);
  const plotLeft = labelWidth + leftGutter, plotWidth = width - plotLeft - rightGutter;
  const x = (v: number) => plotLeft + ((v - lower) / (upper - lower)) * plotWidth;
  const zero = x(0), height = top + rows.length * rowHeight;
  const marks = rows.map((b, i) => {
    const y = top + i * rowHeight + (rowHeight - barHeight) / 2, end = x(b.value), mid = y + barHeight / 2;
    const shown = clip(b.label, labelWidth - 12, 6.4);
    const text = `<text class="viz-label" x="${n(labelWidth - 10)}" y="${n(mid)}" dy=".35em" text-anchor="end">${html(shown)}</text>`;
    const interval = typeof b.low === "number" && typeof b.high === "number"
      ? `<path class="viz-interval" d="M${n(x(b.low))},${n(mid)}H${n(x(b.high))}M${n(x(b.low))},${n(mid - 4)}v8M${n(x(b.high))},${n(mid - 4)}v8"/>` : "";
    const beyond = typeof b.high === "number" && b.value >= 0 ? Math.max(end, x(b.high)) : typeof b.low === "number" && b.value < 0 ? Math.min(end, x(b.low)) : end;
    const tip = `${b.label}: ${values[i]}${typeof b.low === "number" && typeof b.high === "number" ? ` (${format(b.low)} to ${format(b.high)})` : ""}${b.note ? ` · ${b.note}` : ""}`;
    return `<g class="viz-row" data-tip="${html(tip)}"><title>${html(tip)}</title><rect class="viz-hit" x="0" y="${n(top + i * rowHeight)}" width="${width}" height="${rowHeight}"/>${b.href ? `<a href="${html(b.href)}" aria-label="${html(tip)}">${text}</a>` : text}<path class="viz-bar" d="${barPath(zero, end, y, barHeight)}"/>${interval}<text class="viz-value" x="${n(beyond + (b.value < 0 ? -gap : gap))}" y="${n(mid)}" dy=".35em" text-anchor="${b.value < 0 ? "end" : "start"}">${html(values[i]!)}</text></g>`;
  }).join("");
  const baseline = `<line class="viz-axis" x1="${n(zero)}" x2="${n(zero)}" y1="0" y2="${height}"/>`;
  return figure("bars", `<svg viewBox="0 0 ${width} ${height}" role="${rows.some((r) => r.href) ? "group" : "img"}" aria-label="${html(options.name)}">${baseline}${marks}</svg>`, options.caption ?? "");
}

export type Series = { name: string; points: { key: string; label: string; value: number | null }[] };

/**
 * Change over ordered periods for up to three series on one axis. Lines break where a period is
 * missing, the last value of each series is labelled, and each period carries a readout of every series.
 */
export function trendChart(series: Series[], options: { unit?: string; name: string; caption?: string; zero?: boolean }) {
  const shown = series.filter((s) => s.points.some((p) => typeof p.value === "number")).slice(0, 3);
  const keys = [...new Map(shown.flatMap((s) => s.points.map((p) => [p.key, p.label] as const))).entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  if (!shown.length || keys.length < 2) return "";
  const unit = options.unit ?? "";
  const all = shown.flatMap((s) => s.points.map((p) => p.value).filter((v): v is number => typeof v === "number"));
  const low = Math.min(...all), high = Math.max(...all);
  const marksAt = ticks(options.zero === false ? low : Math.min(0, low), Math.max(high, 0), 5);
  const step = marksAt.length > 1 ? marksAt[1]! - marksAt[0]! : 1;
  const yMin = Math.min(marksAt[0]!, options.zero === false ? low : Math.min(0, low)), yMax = Math.max(marksAt.at(-1)!, high) > marksAt.at(-1)! ? marksAt.at(-1)! + step : marksAt.at(-1)!;
  const axisValues = yMax > marksAt.at(-1)! ? [...marksAt, yMax] : marksAt;
  const ends = shown.map((s) => { const last = [...s.points].reverse().find((p) => typeof p.value === "number")!; return { name: s.name, key: last.key, value: last.value as number }; });
  const endText = ends.map((e) => shown.length > 1 ? `${e.name} ${compact(e.value, unit)}` : compact(e.value, unit));
  const width = 680, height = 280, top = 14, bottom = 30;
  const left = Math.max(...axisValues.map((v) => chars(compact(v, unit), 6.4))) + 14;
  const right = Math.min(190, Math.max(...endText.map((t) => chars(t, 6.3))) + 18);
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const x = (key: string) => left + (keys.findIndex(([k]) => k === key) / (keys.length - 1)) * plotWidth;
  const y = (v: number) => top + (1 - (v - yMin) / (yMax - yMin)) * plotHeight;
  const grid = axisValues.map((v) => `<line class="${v === 0 ? "viz-axis" : "viz-grid"}" x1="${left}" x2="${n(left + plotWidth)}" y1="${n(y(v))}" y2="${n(y(v))}"/><text class="viz-tick" x="${left - 8}" y="${n(y(v))}" dy=".35em" text-anchor="end">${html(compact(v, unit))}</text>`).join("");
  // At most about eight period labels; the first and last always show.
  const every = Math.ceil(keys.length / 8), lastIndex = keys.length - 1;
  const labelled = new Set(keys.map((_, i) => i).filter((i) => i % every === 0));
  if (!labelled.has(lastIndex)) { labelled.delete(lastIndex - (lastIndex % every)); labelled.add(lastIndex); labelled.add(0); }
  const periods = keys.map(([key, label], i) => labelled.has(i) ? `<text class="viz-tick" x="${n(x(key))}" y="${height - 8}" text-anchor="middle">${html(label)}</text>` : "").join("");
  const lines = shown.map((s, index) => {
    const segments: string[] = [];
    let open = false, path = "";
    for (const [key] of keys) {
      const point = s.points.find((p) => p.key === key);
      if (point && typeof point.value === "number") { path += `${open ? "L" : "M"}${n(x(key))},${n(y(point.value))}`; open = true; }
      else if (open) { segments.push(path); path = ""; open = false; }
    }
    if (path) segments.push(path);
    const dots = s.points.filter((p) => typeof p.value === "number").map((p) => `<circle class="viz-point" cx="${n(x(p.key))}" cy="${n(y(p.value as number))}" r="2"/>`).join("");
    const area = shown.length === 1 && segments.length === 1 ? `<path class="viz-area" d="${segments[0]}V${n(y(Math.max(yMin, Math.min(0, yMax))))}H${n(x(s.points.find((p) => typeof p.value === "number")!.key))}Z"/>` : "";
    const end = ends[index]!;
    return `<g class="viz-series viz-s${index + 1}">${area}<path class="viz-line" d="${segments.join("")}"/>${dots}<circle class="viz-end" cx="${n(x(end.key))}" cy="${n(y(end.value))}" r="4.5"/></g>`;
  }).join("");
  // End labels sit beside their last point, pushed apart when two would overlap.
  const slots = ends.map((e, index) => ({ index, at: y(e.value), x: x(e.key) })).sort((a, b) => a.at - b.at);
  for (let i = 1; i < slots.length; i++) if (slots[i]!.at - slots[i - 1]!.at < 15) slots[i]!.at = slots[i - 1]!.at + 15;
  const labels = slots.map((slot) => `<text class="viz-value" x="${n(slot.x + 10)}" y="${n(Math.min(slot.at, height - bottom))}" dy=".35em">${html(clip(endText[slot.index]!, right - 12, 6.3))}</text>`).join("");
  const band = plotWidth / (keys.length - 1);
  const hits = keys.map(([key, label]) => {
    const rows = shown.map((s) => { const p = s.points.find((point) => point.key === key); return `${s.name}: ${p && typeof p.value === "number" ? compact(p.value, unit) : "not reported"}`; });
    const tip = `${label}\n${rows.join("\n")}`;
    return `<rect class="viz-hit" tabindex="0" role="img" aria-label="${html(tip)}" x="${n(x(key) - band / 2)}" y="${top}" width="${n(band)}" height="${plotHeight}" data-tip="${html(tip)}" data-cross="${n(x(key))}"><title>${html(tip.replaceAll("\n", " · "))}</title></rect>`;
  }).join("");
  const legend = shown.length > 1 ? `<ul class="viz-legend">${shown.map((s, i) => `<li><span class="viz-key viz-s${i + 1}"></span>${html(s.name)}</li>`).join("")}</ul>` : "";
  return figure("trend", `${legend}<svg viewBox="0 0 ${width} ${height}" role="group" aria-label="${html(options.name)}">${grid}${periods}<line class="viz-cross" x1="0" x2="0" y1="${top}" y2="${top + plotHeight}" hidden/>${lines}${labels}${hits}</svg>`, options.caption ?? "");
}

/** A word-sized trend: the path of a series with its latest value marked. */
export function sparkline(values: (number | null)[], name: string) {
  const points = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => typeof p.v === "number");
  if (points.length < 2) return "";
  const width = 120, height = 30, pad = 5;
  const low = Math.min(...points.map((p) => p.v)), high = Math.max(...points.map((p) => p.v));
  const x = (i: number) => pad + (i / (values.length - 1)) * (width - pad * 2);
  const y = (v: number) => high === low ? height / 2 : pad + (1 - (v - low) / (high - low)) * (height - pad * 2);
  const last = points.at(-1)!;
  const path = points.map((p) => `${p.i > 0 && typeof values[p.i - 1] === "number" ? "L" : "M"}${n(x(p.i))},${n(y(p.v))}`).join("");
  const isolated = points.filter((p) => p !== last && typeof values[p.i - 1] !== "number" && typeof values[p.i + 1] !== "number");
  const marks = isolated.map((p) => `<circle class="viz-end" cx="${n(x(p.i))}" cy="${n(y(p.v))}" r="2"/>`).join("");
  return `<svg class="viz-spark" viewBox="0 0 ${width} ${height}" role="img" aria-label="${html(name)}"><path class="viz-line" d="${path}"/>${marks}<circle class="viz-end" cx="${n(x(last.i))}" cy="${n(y(last.v))}" r="3"/></svg>`;
}

const shortCounty: Record<string, string> = { Philadelphia: "Phila.", Montgomery: "Montg.", Burlington: "Burl.", Gloucester: "Glouc." };

/** The nine counties shaded by one value each on a single-hue scale, with the value on each county and a key. */
export function countyMap(values: { fips: string; name: string; value: number | null; href?: string }[], options: { unit?: string; name: string; caption?: string; format?: (v: number) => string }) {
  const known = values.filter((v): v is typeof v & { value: number } => typeof v.value === "number" && Boolean(countyGeometry[v.fips]));
  if (known.length < 3) return "";
  const unit = options.unit ?? "";
  const format = options.format ?? ((v: number) => compact(v, unit));
  const low = Math.min(...known.map((v) => v.value)), high = Math.max(...known.map((v) => v.value));
  const tone = (v: number) => high === low ? 3 : 1 + Math.min(3, Math.floor(((v - low) / (high - low)) * 4));
  const shapes = Object.keys(countyGeometry).map((fips) => {
    const row = values.find((v) => v.fips === fips);
    const has = row && typeof row.value === "number";
    const tip = row ? `${countyFull(fips)}: ${has ? format(row.value as number) : "no value"}` : "";
    const path = `<path d="${countyGeometry[fips]!.path}" fill-rule="evenodd"/>`;
    return `<g data-tone="${has ? tone(row.value as number) : 0}"${tip ? ` data-tip="${html(tip)}"` : ""}>${tip ? `<title>${html(tip)}</title>` : ""}${row?.href ? `<a href="${html(row.href)}" data-county="${fips}" aria-label="${html(tip)}">${path}</a>` : path}</g>`;
  }).join("");
  const labels = values.filter((v) => countyGeometry[v.fips]).map((v) => {
    const { x, y } = countyGeometry[v.fips]!;
    const has = typeof v.value === "number";
    return `<text class="viz-map-label" data-shade="${has ? tone(v.value as number) : 0}" x="${x}" y="${y}"><tspan x="${x}" dy="-.2em">${html(shortCounty[v.name] ?? v.name)}</tspan><tspan class="viz-map-value" x="${x}" dy="1.15em">${has ? html(format(v.value as number)) : "–"}</tspan></text>`;
  }).join("");
  const scale = `<div class="viz-scale" aria-hidden="true"><span>${html(format(low))}</span><i data-tone="1"></i><i data-tone="2"></i><i data-tone="3"></i><i data-tone="4"></i><span>${html(format(high))}</span></div>`;
  return figure("map", `<svg viewBox="${countyViewBox}" role="${values.some((v) => v.href) ? "group" : "img"}" aria-label="${html(options.name)}"><g class="viz-map-shapes">${shapes}</g><g aria-hidden="true">${labels}</g></svg>${scale}`, options.caption ?? "");
}

export type Spread = { name: string; counts: number[]; median: number | null; total: number };

/**
 * How many small areas (tracts, block groups) fall at each value, one strip per county on a shared scale.
 * A more strongly shaded cell holds a larger share of that county's areas; the tick marks the county's median.
 */
export function distributionStrips(rows: Spread[], options: { min: number; max: number; unit?: string; name: string; caption?: string }) {
  const shown = rows.filter((r) => r.total > 0);
  if (!shown.length || !(options.max > options.min)) return "";
  const unit = options.unit ?? "";
  const bins = shown[0]!.counts.length;
  const width = 680, rowHeight = 26, cellHeight = 16, top = 6, bottom = 26;
  const labelWidth = Math.min(120, Math.max(...shown.map((r) => chars(r.name))) + 14);
  const right = Math.max(...shown.map((r) => r.median === null ? 0 : chars(compact(r.median, unit), 6.5))) + 16;
  const plotWidth = width - labelWidth - right, cell = plotWidth / bins;
  const x = (v: number) => labelWidth + ((v - options.min) / (options.max - options.min)) * plotWidth;
  const height = top + shown.length * rowHeight + bottom;
  const strips = shown.map((row, i) => {
    const y = top + i * rowHeight + (rowHeight - cellHeight) / 2;
    const most = Math.max(...row.counts);
    const cells = row.counts.map((count, b) => {
      if (!count) return "";
      const from = options.min + (b / bins) * (options.max - options.min), to = options.min + ((b + 1) / bins) * (options.max - options.min);
      const tip = `${row.name}: ${count.toLocaleString("en-US")} of ${row.total.toLocaleString("en-US")} areas between ${compact(from, unit)} and ${compact(to, unit)}`;
      return `<rect class="viz-cell" data-tone="${1 + Math.min(3, Math.floor((count / most) * 3.999))}" x="${n(labelWidth + b * cell + 1)}" y="${n(y)}" width="${n(Math.max(1, cell - 2))}" height="${cellHeight}" rx="2" data-tip="${html(tip)}"><title>${html(tip)}</title></rect>`;
    }).join("");
    const median = row.median === null ? "" : `<line class="viz-median" x1="${n(x(row.median))}" x2="${n(x(row.median))}" y1="${n(y - 4)}" y2="${n(y + cellHeight + 4)}"/><text class="viz-value" x="${n(width - right + 10)}" y="${n(y + cellHeight / 2)}" dy=".35em">${html(compact(row.median, unit))}</text>`;
    return `<g><text class="viz-label" x="${n(labelWidth - 10)}" y="${n(y + cellHeight / 2)}" dy=".35em" text-anchor="end">${html(row.name)}</text><rect class="viz-track" x="${labelWidth}" y="${n(y)}" width="${n(plotWidth)}" height="${cellHeight}" rx="2"/>${cells}${median}</g>`;
  }).join("");
  const axisY = top + shown.length * rowHeight + 4;
  const axis = ticks(options.min, options.max, 5).map((v) => `<line class="viz-grid" x1="${n(x(v))}" x2="${n(x(v))}" y1="${axisY}" y2="${axisY + 4}"/><text class="viz-tick" x="${n(x(v))}" y="${axisY + 17}" text-anchor="middle">${html(compact(v, unit))}</text>`).join("");
  return figure("spread", `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${html(options.name)}"><text class="viz-tick" x="${n(width - right + 10)}" y="${n(top + 2)}" dy="-.2em">Median</text>${strips}${axis}</svg>`, options.caption ?? "");
}

// The county outlines are EPSG:5070 (Albers equal area conic, NAD83) scaled to the map's view box.
// `scripts/regional-data/fit-county-map.py` fitted the three constants below against the reviewed sites.
const albers = (() => {
  const rad = Math.PI / 180, a = 6378137, e2 = 0.00669438002290;
  const e = Math.sqrt(e2);
  const q = (phi: number) => { const s = Math.sin(phi); return (1 - e2) * (s / (1 - e2 * s * s) - (1 / (2 * e)) * Math.log((1 - e * s) / (1 + e * s))); };
  const m = (phi: number) => Math.cos(phi) / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const phi1 = 29.5 * rad, phi2 = 45.5 * rad, phi0 = 23 * rad, lon0 = -96 * rad;
  const cone = (m(phi1) ** 2 - m(phi2) ** 2) / (q(phi2) - q(phi1));
  const c = m(phi1) ** 2 + cone * q(phi1);
  const rho0 = (a * Math.sqrt(c - cone * q(phi0))) / cone;
  return (lat: number, lon: number) => {
    const rho = (a * Math.sqrt(c - cone * q(lat * rad))) / cone, theta = cone * (lon * rad - lon0);
    return { x: rho * Math.sin(theta), y: rho0 - rho * Math.cos(theta) };
  };
})();
export const mapFit = { scale: 0.0024058, x: 1671623, y: 2149194 };
/** A latitude and longitude in the county map's units. */
export function mapPoint(lat: number, lon: number) {
  const p = albers(lat, lon);
  return { x: (p.x - mapFit.x) * mapFit.scale, y: (mapFit.y - p.y) * mapFit.scale };
}

export function sitePosition(lat: number | null, lon: number | null) {
  if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
  const [, , w, h] = countyViewBox.split(" ").map(Number) as [number, number, number, number];
  const p = mapPoint(lat, lon);
  if (p.x >= 0 && p.y >= 0 && p.x <= w && p.y <= h) return p;
}

/** Sites as dots over the county outlines. */
export function siteMap(sites: { name: string; lat: number | null; lon: number | null; note?: string; index?: number }[], options: { name: string; caption?: string }) {
  const dots = sites.flatMap((site) => {
    const p = sitePosition(site.lat, site.lon);
    if (!p) return [];
    const tip = site.note ? `${site.name}\n${site.note}` : site.name;
    const dot = `<circle class="viz-dot" cx="${n(p.x)}" cy="${n(p.y)}" r="2.6" data-tip="${html(tip)}"><title>${html(tip.replace("\n", " · "))}</title></circle>`;
    return [site.index === undefined ? dot : `<a id="pin-${site.index}" tabindex="-1" href="#address-${site.index}" aria-label="${html(site.name)}">${dot}</a>`];
  });
  if (!dots.length) return "";
  const outlines = Object.values(countyGeometry).map((county) => `<path d="${county.path}" fill-rule="evenodd"/>`).join("");
  return figure("sites", `<svg viewBox="${countyViewBox}" role="${sites.some(s => s.index !== undefined) ? "group" : "img"}" aria-label="${html(options.name)}"><g class="viz-outlines">${outlines}</g>${dots.join("")}</svg>`, options.caption ?? "");
}

export type GridCell = { state: "efile" | "scan" | "unverified"; amended?: boolean; href?: string; tip: string };

/** Which fiscal years each filer has a return for, and in what form: one row per filer, one column per year. */
export function coverageGrid(rows: { name: string; href?: string; cells: Record<string, GridCell> }[], years: string[], options: { name: string; caption?: string }) {
  if (!rows.length || !years.length) return "";
  const width = 680, rowHeight = 22, top = 22, size = 13;
  const labelWidth = Math.min(280, Math.max(...rows.map((r) => chars(r.name))) + 14);
  const cellWidth = (width - labelWidth - 4) / years.length;
  const height = top + rows.length * rowHeight + 4;
  const head = years.map((year, i) => `<text class="viz-tick" x="${n(labelWidth + i * cellWidth + cellWidth / 2)}" y="12" text-anchor="middle">${cellWidth < 26 ? "’" + year.slice(2) : year}</text>`).join("");
  const body = rows.map((row, r) => {
    const y = top + r * rowHeight, mid = y + rowHeight / 2;
    const label = `<text class="viz-label" x="${n(labelWidth - 10)}" y="${n(mid)}" dy=".35em" text-anchor="end">${html(clip(row.name, labelWidth - 14))}</text>`;
    const cells = years.map((year, i) => {
      const cell = row.cells[year];
      const cx = labelWidth + i * cellWidth + cellWidth / 2;
      if (!cell) return `<circle class="viz-none" cx="${n(cx)}" cy="${n(mid)}" r="1.2"/>`;
      const mark = `<rect class="viz-file viz-${cell.state}" x="${n(cx - size / 2)}" y="${n(mid - size / 2)}" width="${size}" height="${size}" rx="3" data-tip="${html(cell.tip)}"><title>${html(cell.tip)}</title></rect>${cell.amended ? `<circle class="viz-amended" cx="${n(cx + size / 2 - 1)}" cy="${n(mid - size / 2 + 1)}" r="2.6"/>` : ""}`;
      return cell.href ? `<a href="${html(cell.href)}" aria-label="${html(cell.tip)}">${mark}</a>` : mark;
    }).join("");
    return `<g>${row.href ? `<a href="${html(row.href)}" aria-label="${html(row.name)}">${label}</a>` : label}${cells}</g>`;
  }).join("");
  const legend = `<ul class="viz-legend"><li><span class="viz-swatch viz-efile"></span>Electronic return</li><li><span class="viz-swatch viz-scan"></span>Verified scan</li><li><span class="viz-swatch viz-unverified"></span>Paper return, not verified</li><li><span class="viz-swatch viz-amended-key"></span>Amended return</li></ul>`;
  return figure("grid", `${legend}<svg viewBox="0 0 ${width} ${height}" role="group" aria-label="${html(options.name)}">${head}${body}</svg>`, options.caption ?? "");
}

export type Tile = { label: string; value: string; note?: string; change?: string; trend?: (number | null)[]; trendName?: string };

/**
 * A band of headline figures: one panel, a figure per cell. A figure can carry the path that led
 * to it and how it moved since the period before, so the number is never shown without its context.
 */
export function statTiles(tiles: Tile[]) {
  return `<dl class="viz-tiles">${tiles.map((t) => {
    const path = t.trend ? sparkline(t.trend, t.trendName ?? `${t.label} over time`) : "";
    return `<div><dt>${html(t.label)}</dt><dd class="viz-tile-figure"><span>${html(t.value)}</span>${path}</dd>${t.change ? `<dd class="viz-tile-change">${html(t.change)}</dd>` : ""}${t.note ? `<dd class="viz-tile-note">${html(t.note)}</dd>` : ""}</div>`;
  }).join("")}</dl>`;
}

/** How a figure moved from the one before it: "Up 8.0% from Jun 2024". */
export function changeFrom(now: number | null | undefined, before: number | null | undefined, since: string) {
  if (typeof now !== "number" || typeof before !== "number" || before === 0) return undefined;
  const moved = ((now - before) / Math.abs(before)) * 100;
  const size = Math.abs(moved) >= 100 ? Math.abs(moved).toFixed(0) : Math.abs(moved).toFixed(1);
  return Math.abs(moved) < 0.05 ? `Level with ${since}` : `${moved > 0 ? "▲ Up" : "▼ Down"} ${size}% from ${since}`;
}

/** One filer's fiscal years as a strip of squares, in the coverage grid's own marks. */
export function yearStrip(years: string[], cells: Record<string, GridCell>, name: string) {
  const size = 11, step = 15, height = 26;
  const marks = years.map((year, i) => {
    const cell = cells[year], x = i * step;
    if (!cell) return `<circle class="viz-none" cx="${x + size / 2}" cy="${size / 2}" r="1.2"/>`;
    return `<rect class="viz-file viz-${cell.state}" x="${x}" y="0" width="${size}" height="${size}" rx="2.5" data-tip="${html(cell.tip)}"><title>${html(cell.tip)}</title></rect>${cell.amended ? `<circle class="viz-amended" cx="${x + size - 1}" cy="1" r="2.4"/>` : ""}`;
  }).join("");
  return `<svg class="viz-strip" viewBox="0 -3 ${years.length * step} ${height}" width="${years.length * step}" height="${height}" role="img" aria-label="${html(name)}">${marks}<text class="viz-tick" x="0" y="${height - 5}">${html(years[0]!)}</text><text class="viz-tick" x="${(years.length - 1) * step + size}" y="${height - 5}" text-anchor="end">${html(years.at(-1)!)}</text></svg>`;
}

// ---- Ratio grammar: hospital amounts per HCPCS billing unit ÷ Medicare's Part B payment limit for the
// quarter, on one log axis. The ledger is an HTML grid in the .county-plot idiom (it reflows on phones);
// the reference rules are drawn by each strip's CSS background at the --ref-* positions. The helpers only
// place figures the loader computed: kinds of amount are separate marks, never summed or stacked.

/** The three reference rules, the same on every ratio chart: 1× solid --text, ASP dotted, ASP −22.5% dashed. */
export const ratioReferences = [
  { ratio: 1, name: "Medicare limit", key: "limit" },
  { ratio: 0.9434, name: "ASP", key: "asp" },
  { ratio: 0.7311, name: "ASP −22.5%", key: "340b" },
] as const;

const defaultRatioDomain: [number, number] = [0.25, 40];

/** Log position 0–100 (%) on the domain, clamped to its ends. */
export function ratioScale(domain: [number, number] = defaultRatioDomain): (ratio: number) => number {
  const [low, high] = domain[0] > 0 && domain[1] > domain[0] ? domain : defaultRatioDomain;
  const from = Math.log(low), span = Math.log(high) - from;
  return (ratio: number) => {
    if (Number.isNaN(ratio)) return 0;
    const at = (Math.log(Math.min(high, Math.max(low, ratio))) - from) / span;
    return Math.round(at * 10000) / 100;
  };
}

/** Axis ticks: 0.25 0.5 1 2 5 10 20 40 on a wide domain (its ends always stated), or the sparse set for narrow strips. */
function ratioTicks([low, high]: [number, number], sparse: boolean) {
  const set = sparse ? [0.5, 1, 2, 5, 10, 40] : high / low >= 10 ? [0.25, 0.5, 1, 2, 5, 10, 20, 40] : [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
  const inside = set.filter((t) => t >= low && t <= high);
  if (!sparse) {
    if (!inside.includes(low)) inside.unshift(low);
    if (!inside.includes(high)) inside.push(high);
  }
  return inside;
}

const times = (ratio: number) => `${ratio.toFixed(2)}×`;

export type RatioMark = "negotiated" | "unknown" | "other" | "medicare" | "medicaid" | "cash" | "gross" | "cost" | "apart";
export type RatioRow = {
  label: string; href?: string; rank?: number; code?: string; awp?: boolean;   // awp: draw only the 1× rule
  range?: [number, number]; rangeKind?: "negotiated" | "cost";
  marks: { kind: RatioMark; value: number }[];                                  // never summed; one mark per kind
  value: string; count?: number; empty?: string;                                // empty → "No amount in band"
  tip: string;                                                                   // "Name code\nKind: 1.04× (0.87–2.42×, 14 publishers)…"
};

// Shape carries the kind (and the plan type, in one hue): ● negotiated or commercial, ▲ Medicare plans,
// ■ Medicaid plans, ○ cash, ◆ gross charge, | estimated cost, and a small grey dot for lines filed as negotiated
// excluded from the pooled median. An outlined square means no stated plan type.
const ratioMarkKinds: Record<RatioMark, { className: string; name: string; layer: number }> = {
  cost: { className: "rl-cost", name: "Estimated cost", layer: 0 },
  unknown: { className: "rl-unknown", name: "Plan type not stated", layer: 5 },
  apart: { className: "rl-apart", name: "Self-pay, Medigap, military, VA and other federal programs (outside the pooled median)", layer: 0 },
  gross: { className: "rl-gross", name: "Gross charge", layer: 1 },
  cash: { className: "rl-cash", name: "Cash price", layer: 2 },
  medicaid: { className: "rl-medicaid", name: "Medicaid plans", layer: 3 },
  medicare: { className: "rl-medicare", name: "Medicare plans", layer: 4 },
  other: { className: "rl-neg", name: "Commercial and other plans", layer: 5 },
  negotiated: { className: "rl-neg", name: "Negotiated median", layer: 6 },
};
const awpNote = "AWP-based limit. ASP lines do not apply.";
/** The most rows one ledger draws; past it the footer reads "First 500 of n rows" unless the view gives its own. */
const ledgerMost = 500;

function ratioRow(row: RatioRow, x: (ratio: number) => number) {
  const seen = new Set<RatioMark>();
  const marks: { kind: RatioMark; value: number }[] = [];
  for (const mark of row.marks) {
    if (seen.has(mark.kind) || !ratioMarkKinds[mark.kind] || !Number.isFinite(mark.value) || mark.value <= 0) continue;
    seen.add(mark.kind);
    marks.push(mark);
  }
  marks.sort((a, b) => ratioMarkKinds[a.kind].layer - ratioMarkKinds[b.kind].layer);
  const range = row.range && row.range.every((v) => Number.isFinite(v) && v > 0) ? [Math.min(...row.range), Math.max(...row.range)] as const : null;
  const drawn = [
    range ? `<i class="rl-range${row.rangeKind === "cost" ? " is-cost" : ""}" style="left:${x(range[0])}%;width:${Math.max(.4, Math.round((x(range[1]) - x(range[0])) * 100) / 100)}%"></i>` : "",
    ...marks.map((m) => `<b class="rl-m ${ratioMarkKinds[m.kind].className}" style="left:${x(m.value)}%"></b>`),
  ].join("");
  const strip = drawn || `<span class="rl-empty">${html(row.empty || "No amount in band")}</span>`;
  const tip = row.awp && !/AWP/.test(row.tip) ? `${row.tip}\n${awpNote}` : row.tip;
  const label = row.href ? `<a href="${html(row.href)}">${html(row.label)}</a>` : `<span class="rl-label">${html(row.label)}</span>`;
  const rank = typeof row.rank === "number" ? `<span class="rl-rank">${row.rank}</span>` : "";
  const code = row.code || row.awp ? `<span class="rl-code">${row.awp ? `<b class="rl-awp">AWP</b>${row.code ? " " : ""}` : ""}${html(row.code ?? "")}</span>` : "";
  const counted = typeof row.count === "number" && Number.isFinite(row.count) ? ` <small>${row.count.toLocaleString("en-US")}</small>` : "";
  return `<li${row.awp ? ` class="is-awp"` : ""} data-tip="${html(tip)}"${row.href ? "" : ` tabindex="0"`}><span class="rl-name">${rank}${label}${code}</span><span class="rl-strip"${drawn ? ' aria-hidden="true"' : ""}>${strip}</span><span class="rl-value">${html(row.value || "—")}${counted}</span></li>`;
}

/** Ruled ledger: figure.viz.viz-ratio > [legend] .rl-head > (p.rl-group + ol.rl)* > .rl-foot, figcaption. */
export function ratioLedger(groups: { label?: string; rows: RatioRow[] }[], options: {
  name: string; valueHead: string; caption: string; legend?: RatioMark[]; rangeNote?: string;
  axisName?: string; domain?: [number, number]; wideLabels?: boolean; more?: string;
}): string {
  const total = groups.reduce((sum, group) => sum + group.rows.length, 0);
  if (!total) return "";
  const domain = options.domain ?? defaultRatioDomain;
  const x = ratioScale(domain);
  // A reference outside the domain is parked off the strip (a no-repeat background beyond the box is not painted).
  const refs = ratioReferences.map((r) => ({ ...r, inside: r.ratio >= domain[0] && r.ratio <= domain[1], at: x(r.ratio) }));
  const style = refs.map((r) => `--ref-${r.key}:${r.inside ? `${r.at}%` : "-9px"}`).join(";");
  const tickMarks = ratioTicks(domain, Boolean(options.wideLabels)).map((t) => {
    const at = x(t);
    return `<i${at <= 0 ? ` class="is-start"` : at >= 100 ? ` class="is-end"` : ""} style="left:${at}%">${t}×</i>`;
  }).join("");
  const refNames = refs.filter((r) => r.inside).map((r) => `<i class="is-${r.key}" style="left:${r.at}%">${html(r.name)}</i>`).join("");
  const head = `<div class="rl-head" aria-hidden="true"><span class="rl-axisname">${html(options.axisName ?? "Per billing unit ÷ Medicare limit")}</span><span class="rl-axis"><span class="rl-refnames">${refNames}</span><span class="rl-ticks">${tickMarks}</span></span><span class="rl-valuehead">${html(options.valueHead)}</span></div>`;
  const foot = `<div class="rl-head rl-foot" aria-hidden="true"><span></span><span class="rl-axis"><span class="rl-ticks">${tickMarks}</span></span><span></span></div>`;
  let room = ledgerMost;
  const body = groups.map((group) => {
    const rows = group.rows.slice(0, Math.max(0, room));
    room -= rows.length;
    if (!rows.length) return "";
    return `${group.label ? `<p class="rl-group">${html(group.label)}</p>` : ""}<ol class="rl">${rows.map((row) => ratioRow(row, x)).join("")}</ol>`;
  }).join("");
  const more = options.more ?? (total > ledgerMost ? html(`First ${ledgerMost} of ${total.toLocaleString("en-US")} rows`) : "");
  const legend = options.legend?.length ? ratioLegend(options.legend, options.rangeNote) : "";
  return `<figure class="viz viz-ratio${options.wideLabels ? " is-wide-labels" : ""}" style="${style}" aria-label="${html(options.name)}">${legend}${head}${body}${foot}${more ? `<p class="rl-more">${more}</p>` : ""}${options.caption ? `<figcaption>${options.caption}</figcaption>` : ""}</figure>`;
}

/** ul.viz-legend.rl-legend with the real mark shapes. */
export function ratioLegend(marks: RatioMark[], rangeNote?: string): string {
  const kinds = [...new Set(marks)].filter((kind) => ratioMarkKinds[kind]);
  const items = kinds.map((kind) => `<li><span class="rl-key" aria-hidden="true"><b class="rl-m ${ratioMarkKinds[kind].className}"></b></span>${html(ratioMarkKinds[kind].name)}</li>`);
  const costOnly = kinds.length > 0 && kinds.every((kind) => kind === "cost");
  if (rangeNote) items.push(`<li><span class="rl-key" aria-hidden="true"><i class="rl-range${costOnly ? " is-cost" : ""}"></i></span>${html(rangeNote)}</li>`);
  return items.length ? `<ul class="viz-legend rl-legend">${items.join("")}</ul>` : "";
}

const middle = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b), half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
};

/**
 * Rug strips (SVG): per row, files of group a (blue) and c (grey) with median ticks and both medians at the right.
 * Files beyond the axis are pinned at its edge and counted in the row's readout. Pass aMedian/cMedian when the
 * loader computed them; otherwise the median of the drawn values is used. At most 40 rows.
 */
export function ratioStrips(rows: { name: string; code: string; basis?: string; href?: string; a: number[]; c: number[]; aMedian?: number | null; cMedian?: number | null }[], options: {
  name: string; domain?: [number, number]; aName?: string; cName?: string; caption?: string;                     // default 0.5–2, "340B", "Other"
}): string {
  const shown = rows.slice(0, 40);
  if (!shown.length) return "";
  const domain = options.domain ?? [0.5, 2];
  const aName = options.aName ?? "340B", cName = options.cName ?? "Other";
  const scale = ratioScale(domain);
  const width = 680, labelWidth = 150, valueWidth = 128, top = 40, rowHeight = 38;
  const right = width - valueWidth - 10;
  const pos = (v: number) => labelWidth + (scale(v) / 100) * (right - labelWidth);
  const bottom = top + rowHeight * shown.length;
  const aAt = width - valueWidth / 2 - 30;
  const grid = ratioTicks(domain, false).map((t) => `<line class="viz-grid" x1="${n(pos(t))}" x2="${n(pos(t))}" y1="${top}" y2="${bottom}"/><text class="viz-tick" x="${n(pos(t))}" y="${bottom + 16}" text-anchor="middle">${t}×</text>`).join("");
  const heads = `<text class="viz-tick viz-col-head" x="${n(aAt)}" y="${top - 8}" text-anchor="end">${html(aName)}</text><text class="viz-tick viz-col-head" x="${width}" y="${top - 8}" text-anchor="end">${html(cName)}</text>`;
  const inside = ratioReferences.filter(r => r.ratio >= domain[0] && r.ratio <= domain[1]);
  const tight = pos(0.9434) - pos(0.7311) < 70;
  const refs = inside.map((r) => {
    const style = r.key === "limit" ? " is-main" : r.key === "340b" ? " is-alt" : "";
    const start = r.key === "limit";
    const y = r.key === "340b" && tight ? top - 22 : top - 10;
    const x = n(pos(r.ratio));
    const line = (from: number, to: number) => `<line class="viz-ref${style}" x1="${x}" x2="${x}" y1="${from}" y2="${to}"/>`;
    // Never run an ASP rule through a row based on a different or unknown price index.
    const lines = start || shown.every(row => row.basis === "ASP") ? line(y + 4, bottom)
      : shown.map((row, i) => row.basis === "ASP" ? line(top + i * rowHeight, top + (i + 1) * rowHeight) : "").join("");
    return lines && `${lines}<text class="viz-tick viz-ref-name" x="${n(pos(r.ratio) + (start ? 4 : -4))}" y="${y}" text-anchor="${start ? "start" : "end"}">${html(r.name)}</text>`;
  }).join("");
  const body = shown.map((row, i) => {
    const y = top + i * rowHeight;
    const asp = row.basis === "ASP";
    const basis = asp ? "" : " · " + (row.basis ?? "Unknown");
    let tip = `${row.name} ${row.code}${asp ? "" : "\nLimit basis" + basis}`;
    const medians: string[] = [];
    const tracks = ([["a", aName, row.a, row.aMedian, y + 9], ["c", cName, row.c, row.cMedian, y + 22]] as const).map(([key, name, raw, given, at]) => {
      const values = raw.filter((v) => Number.isFinite(v) && v > 0);
      if (!values.length) { medians.push("—"); return ""; }
      const median = typeof given === "number" && Number.isFinite(given) ? given : middle(values);
      medians.push(times(median));
      const below = asp ? `, ${values.filter(v => v < 0.7311).length} below ASP −22.5%` : "";
      const under = values.filter(v => v < domain[0]).length, over = values.filter(v => v > domain[1]).length;
      tip += `\n${name}: ${values.length} ${values.length === 1 ? "file" : "files"}, median ${times(median)}${below}${under ? `, ${under} below ${domain[0]}×` : ""}, ${over} above ${domain[1]}×`;
      const rug = values.map((v) => `<line x1="${n(pos(v))}" x2="${n(pos(v))}" y1="${n(at - 4)}" y2="${n(at + 4)}"/>`).join("");
      return `<g class="viz-rug viz-rug-${key}" aria-hidden="true">${rug}</g><line class="viz-median" x1="${n(pos(median))}" x2="${n(pos(median))}" y1="${n(at - 6.5)}" y2="${n(at + 6.5)}"/>`;
    }).join("");
    const files = row.a.length + row.c.length;
    const name = `<text class="viz-lane-name" x="0" y="${y + 15}">${html(clip(row.name, labelWidth - 10, 6.6))}</text>`;
    return `<g class="viz-row"${row.href ? "" : ` tabindex="0"`} data-tip="${html(tip)}"><title>${html(tip.replaceAll("\n", " · "))}</title><rect class="viz-hit" x="0" y="${y}" width="${width}" height="${rowHeight}"/>${tracks}${row.href ? `<a href="${html(row.href)}" aria-label="${html(tip.replaceAll("\n", " · "))}">${name}</a>` : name}<text class="viz-tick" x="0" y="${y + 29}">${html(row.code)} · ${files} ${files === 1 ? "file" : "files"}${html(basis)}</text><text class="viz-value" x="${n(aAt)}" y="${y + 19}" dy=".35em" text-anchor="end">${medians[0]}</text><text class="viz-value is-muted" x="${width}" y="${y + 19}" dy=".35em" text-anchor="end">${medians[1]}</text><line class="viz-lane" x1="0" x2="${width}" y1="${y + rowHeight}" y2="${y + rowHeight}"/></g>`;
  }).join("");
  const legend = `<ul class="viz-legend rl-legend"><li><span class="rl-key" aria-hidden="true"><i class="rug-key is-a"></i></span>${html(aName)} files</li><li><span class="rl-key" aria-hidden="true"><i class="rug-key is-c"></i></span>${html(cName)} files</li><li><span class="rl-key" aria-hidden="true"><i class="rug-key is-median"></i></span>Median</li></ul>`;
  const svg = `<svg viewBox="0 0 ${width} ${bottom + 24}" role="group" aria-label="${html(options.name)}"><line class="viz-lane is-top" x1="0" x2="${width}" y1="${top}" y2="${top}"/>${heads}${grid}${body}${refs}</svg>`;
  return figure("rugs", `${legend}<div class="viz-scroll"><div>${svg}</div></div>`, options.caption ?? "");
}

// ---- Figure band and code panel

/** statTiles() content in the unboxed band: dl.figure-band.is-traced > div > dt + dd(.band-figure strong + sparkline, .band-change, span). */
export function figureBand(tiles: Tile[]): string {
  if (!tiles.length) return "";
  return `<dl class="figure-band is-traced">${tiles.map((t) => {
    const path = t.trend ? sparkline(t.trend, t.trendName ?? `${t.label} over time`) : "";
    return `<div><dt>${html(t.label)}</dt><dd><span class="band-figure"><strong>${html(t.value)}</strong>${path}</span>${t.change ? `<span class="band-change">${html(t.change)}</span>` : ""}${t.note ? `<span>${html(t.note)}</span>` : ""}</dd></div>`;
  }).join("")}</dl>`;
}

/** Quarters a code was in effect, in yearStrip marks: filled .viz-efile squares, a .viz-none dot otherwise; first/last labels.
 *  noLimit marks a quarter in effect without a Part B payment limit: an open square. */
export function quarterStrip(quarters: { key: string; label: string; inEffect: boolean; noLimit?: boolean }[], name: string): string {
  if (!quarters.length) return "";
  const size = 11, step = 15, height = 26;
  const marks = quarters.map((q, i) => {
    const x = i * step, tip = `${q.label}: ${q.inEffect ? q.noLimit ? "in effect, no Part B limit this quarter" : "in effect" : "not in effect"}`;
    if (q.inEffect && q.noLimit) return `<rect class="viz-file viz-unverified viz-nolimit" x="${x + .75}" y=".75" width="${size - 1.5}" height="${size - 1.5}" rx="2" data-tip="${html(tip)}"><title>${html(tip)}</title></rect>`;
    return q.inEffect
      ? `<rect class="viz-file viz-efile" x="${x}" y="0" width="${size}" height="${size}" rx="2.5" data-tip="${html(tip)}"><title>${html(tip)}</title></rect>`
      : `<circle class="viz-none" cx="${x + size / 2}" cy="${size / 2}" r="1.2" data-tip="${html(tip)}"><title>${html(tip)}</title></circle>`;
  }).join("");
  const last = (quarters.length - 1) * step + size;
  const labels = `<text class="viz-tick" x="0" y="${height - 5}">${html(quarters[0]!.label)}</text>${quarters.length > 1 ? `<text class="viz-tick" x="${last}" y="${height - 5}" text-anchor="end">${html(quarters.at(-1)!.label)}</text>` : ""}`;
  return `<svg class="viz-strip viz-quarters" viewBox="0 -3 ${quarters.length * step} ${height}" width="${quarters.length * step}" height="${height}" role="img" aria-label="${html(name)}">${marks}${labels}</svg>`;
}
