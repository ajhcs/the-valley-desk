import type { CommonsDb } from "./commons";
import { codeReader } from "./code-meanings";
import { changeFrom, countyMap, figureBand, ratioStrips, sparkline, ticks } from "./commons-charts";
import { countyFull, countyNames, QueryError } from "./commons-query";
import { countyParam, unifiedReader } from "./commons-unified";
import { hospitalClosedLabel, hospitalName } from "./hospital-names";
import { icon } from "../ingest/public-directory-icons";
import { count, externalLink, html, timestamp } from "../ingest/public-directory-ui";

// The 340B overview page (B1–B5 of the Commons pricing and 340B design): the figure band, covered
// entities by county, contracts and registrations by year, the contract-pharmacy network by month
// (regional, or one covered entity), hospitals against the DSH threshold, and the audit and
// disclosure ledgers. Every figure comes from the unified Commons routes (/340b, /340b/dsh,
// /340b/events, /340b/entities); the page draws what the loader computed and adds no totals of its own
// beyond the nine-county sums named below. B4, drug prices and the 340B line, reads the code-meanings
// drug-overview row and one /drug-prices?drugs= answer (at most 8 drug rows); its per-drug medians of
// the files' negotiated medians are the one figure computed here, because no row holds them. It needs no script: filters are one GET form, and the
// charts carry <title>s and data-tip readouts for public/directory-charts.js.

type Row = Record<string, unknown>;
type Result = { status: number; title: string; content: string };
type Entity = "all" | "hospital" | "other";
type Registration = "all" | "participating" | "future" | "ended" | "none";
type AuditOutcome = "" | "findings" | "no-findings";
type State = { county?: string; entity: Entity; registration: Registration; subject?: string; drug?: string;
  auditYear?: string; auditOutcome?: AuditOutcome; auditAll?: boolean;
  /** Hospitals registered outside the nine counties: no hospital profile exists, so none is linked. */
  noProfile?: Set<string>;
  /** Hospitals that took part earlier but are not in the current export, by CCN. */
  earlier?: Map<string, Row>;
  /** The export date the page states when a hospital has no registration. */
  notInExport?: string };

const base = "/discover/data";
const api = "/api/data/v1";
const title = "340B drug pricing program";
const idPattern = /^[A-Za-z0-9][A-Za-z0-9:._ -]{0,119}$/;
const drugPattern = /^[A-Za-z0-9]{1,16}$/;
/** How many drugs B4 draws by default: the first in Part B rank with negotiated rates. */
const drugsShown = 8;
const entityLabels: Record<Entity, string> = { all: "All covered entities", hospital: "Hospitals", other: "Health centers and grantees" };
const registrationLabels: Record<Registration, string> = {
  all: "All registrations", participating: "Participating", future: "Not yet started", ended: "Ended", none: "No registration",
};
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const auditGuide = "https://www.hrsa.gov/opa/program-integrity";
const auditSummarySize = 6;

// ---- small readers: the bodies are JSON, so every field is checked before it is drawn.
const num = (v: unknown): number | undefined => typeof v === "number" && Number.isFinite(v) ? v : undefined;
const str = (v: unknown): string => typeof v === "string" ? v : "";
const obj = (v: unknown): Row => v && typeof v === "object" && !Array.isArray(v) ? v as Row : {};
const list = (v: unknown): Row[] => Array.isArray(v) ? v.filter((x): x is Row => Boolean(x) && typeof x === "object" && !Array.isArray(x)) : [];
const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && Boolean(x)) : [];
const pairs = (v: unknown): [string, number][] => Array.isArray(v)
  ? v.filter((p): p is [string, number] => Array.isArray(p) && typeof p[0] === "string" && typeof p[1] === "number") : [];
const numbers = (v: unknown): number[] => Array.isArray(v) ? v.map((x) => typeof x === "number" ? x : 0) : [];
const series = (v: unknown): [string, number][] => Object.entries(obj(v)).filter((e): e is [string, number] => typeof e[1] === "number").sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
const n1 = (v: number) => String(Math.round(v * 10) / 10);

const acronyms = new Set(["CVS", "UMC", "LLC", "PA", "NJ", "HUP", "CHOP", "MHD", "JHN", "II", "III", "IV", "US", "USA", "RWJ", "AIDS", "HIV", "PC", "LP", "PBM", "ESRD", "SNF", "DSH", "RRC", "SCH"]);
const smallWords = new Set(["of", "the", "and", "at", "for", "in", "on", "a", "an", "to", "by"]);
/** Publisher capitals become title case; names that already mix cases are kept. 340b is always 340B. */
function display(name: string) {
  const fixed = name.replace(/340b/gi, "340B");
  if (/[a-z]/.test(fixed.replace(/340B/g, ""))) return fixed;
  return fixed.toLowerCase().split(/(\s+|-|\/)/).map((word, i) => {
    const bare = word.replace(/[^A-Za-z]/g, "").toUpperCase();
    if (acronyms.has(bare)) return word.toUpperCase();
    if (i > 0 && smallWords.has(word)) return word;
    return word.replace(/^([^a-z]*)([a-z])/, (_, lead: string, c: string) => lead + c.toUpperCase());
  }).join("").replace(/\b(\d+)B\b/g, "$1B");
}
/** A short label for a strip note: the place name without the system prefix or the word Hospital. */
function shortName(name: string) {
  return display(name)
    .replace(/^(Jefferson Health - |Jefferson |Temple Health - |Virtua |Penn Medicine )/, "")
    .replace(/(, The|, Inc\.?|,? Hospitals?| Medical Center| Memorial Hospital| Hospital| Campus)+$/g, "")
    .trim() || display(name);
}
const titleCase = (v: string) => v.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, sp: string, ch: string) => sp + ch.toUpperCase());
/** A figure an older card does not carry prints a dash, never 0. */
const known = (v: unknown) => num(v) === undefined ? "—" : count(num(v)!);
const when = (date: string) => {
  const [y, m, d] = date.split("-");
  if (!y) return "";
  if (!m) return y;
  return d ? `${months[Number(m) - 1]} ${Number(d)}, ${y}` : `${months[Number(m) - 1]} ${y}`;
};
const quarterName = (key: string) => {
  const m = /^(\d{4})-(?:Q([1-4])|(\d{2}))$/.exec(key);
  if (!m) return key;
  return `Q${m[2] ?? Math.ceil(Number(m[3]) / 3)} ${m[1]}`;
};
const ccnOf = (id: string) => /^facility:([A-Za-z0-9]{6,10})$/.exec(id)?.[1];
/** Hospital links go to the one-page hospital profile, except for hospitals that have none. */
const hospitalHref = (id: string, state?: State) => {
  const ccn = ccnOf(id);
  return ccn && !state?.noProfile?.has(id) ? `${base}?view=hospital&id=facility:${ccn}` : undefined;
};
const lower1 = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const volumeNote = "A contract does not show how many prescriptions or dollars pass through it.";
const volumeLine = () => `<p class="p340b-line">${html(volumeNote)}</p>`;
const money = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const wholeMoney = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
const pct2 = (v: number) => `${v.toFixed(2)}%`;
const recordHref = (id: string) => `${base}?view=records&id=${encodeURIComponent(id)}`;
const a = (href: string | undefined, label: string, attrs = "") => href ? `<a href="${html(href)}"${attrs}>${html(label)}</a>` : html(label);

function pageUrl(state: State, changes: Partial<State> = {}) {
  const s = { ...state, ...changes };
  const p = new URLSearchParams({ view: "340b" });
  if (s.county) p.set("county", s.county);
  if (s.entity !== "all") p.set("entity", s.entity);
  if (s.registration !== "all") p.set("registration", s.registration);
  if (s.subject) p.set("subject", s.subject);
  if (s.drug) p.set("drug", s.drug);
  if (s.auditYear) p.set("audit_year", s.auditYear);
  if (s.auditOutcome) p.set("audit_outcome", s.auditOutcome);
  if (s.auditAll) p.set("audit_rows", "all");
  return `${base}?${p}`;
}

function readState(params: URLSearchParams): State {
  const pick = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
    const v = params.get(name);
    if (v === null || v === "") return fallback;
    if (!(allowed as readonly string[]).includes(v)) throw new QueryError(`${name} must be one of ${allowed.filter(Boolean).join(", ")}.`);
    return v as T;
  };
  const rawCounty = params.get("county");
  const county = rawCounty ? countyParam(params) : undefined;
  const subject = params.get("subject") || undefined;
  if (subject !== undefined && !idPattern.test(subject)) throw new QueryError("Invalid subject.");
  const drug = params.get("drug") || undefined;
  if (drug !== undefined && !drugPattern.test(drug)) throw new QueryError("Invalid drug.");
  const auditYear = params.get("audit_year") || undefined;
  if (auditYear && !/^20\d{2}$/.test(auditYear)) throw new QueryError("Choose a four-digit audit fiscal year.");
  return {
    county,
    entity: pick("entity", ["all", "hospital", "other"] as const, "all"),
    registration: pick("registration", ["all", "participating", "future", "ended", "none"] as const, "all"),
    subject,
    drug: drug?.toUpperCase(),
    auditYear, auditOutcome: pick("audit_outcome", ["", "findings", "no-findings"] as const, ""), auditAll: params.get("audit_rows") === "all",
  };
}

// ---- house pieces
const section = (label: string, scope: string, body: string, id = "") =>
  `<section class="record-section"${id ? ` id="${id}"` : ""}><h2 class="label-row">${html(label)}${scope ? `<span class="section-scope">${scope}</span>` : ""}</h2>${body}</section>`;
const figure = (kind: string, body: string, caption: string, extra = "") =>
  `<figure class="viz viz-${kind}${extra ? " " + extra : ""}">${body}${caption ? `<figcaption>${caption}</figcaption>` : ""}</figure>`;

function meters(rows: [string, number][], name: string) {
  const shown = rows.filter(([, v]) => v > 0);
  if (!shown.length) return "";
  const most = Math.max(...shown.map(([, v]) => v));
  return `<ul class="viz-meters" aria-label="${html(name)}">${shown.map(([label, v]) =>
    `<li><span>${html(label)}</span><svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><line class="viz-meter-track" x1="0" x2="100" y1="3" y2="3"/><line class="viz-meter" x1="0" x2="${n1((v / most) * 100)}" y1="3" y2="3"/></svg><b>${count(v)}</b></li>`).join("")}</ul>`;
}

/** A table that is open on the page (the collapsed `table` below holds "same data" copies of charts). */
function openTable(label: string, head: string[], rows: string[][], numeric: number[] = []) {
  if (!rows.length) return "";
  const cell = (v: string, i: number, tag: "th" | "td") => `<${tag}${numeric.includes(i) ? ' class="num"' : ""}${tag === "th" && i === 0 ? ' scope="row"' : ""}>${v}</${tag}>`;
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="${html(label)}"><table class="data-table is-compact"><caption class="sr-only">${html(label)}</caption><thead><tr>${head.map((h, i) => `<th${numeric.includes(i) ? ' class="num"' : ""} scope="col">${html(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v, i) => cell(v, i, i === 0 ? "th" : "td")).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function table(caption: string, head: string[], rows: string[][], numeric: number[] = []) {
  if (!rows.length) return "";
  const cell = (v: string, i: number, tag: "th" | "td") => `<${tag}${numeric.includes(i) ? ' class="num"' : ""}${tag === "th" && i === 0 ? ' scope="row"' : ""}>${v}</${tag}>`;
  return `<details class="use-snippet p340b-table"><summary>${html(caption)}</summary><div class="table-scroll"><table class="data-table is-compact"><thead><tr>${head.map((h, i) => `<th${numeric.includes(i) ? ' class="num"' : ""} scope="col">${html(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v, i) => cell(v, i, i === 0 ? "th" : "td")).join("")}</tr>`).join("")}</tbody></table></div></details>`;
}

// ---- charts drawn here; they follow the signatures proposed for commons-charts.ts (design §4).

/** Paired columns per period around one axis: began above (--viz-1), ended below (--viz-2), the partial period hatched. */
function divergingColumns(rows: { key: string; label: string; up: number; down: number; partial?: boolean }[], options: {
  name: string; id: string; upName: string; downName: string; valueKeys?: string[]; height?: number;
}) {
  if (rows.length < 2) return "";
  const width = 680, height = options.height ?? 250, left = 44, right = 6, top = 18, bottom = 26;
  const most = Math.max(1, ...rows.map((r) => Math.max(r.up, r.down)));
  const marks = ticks(0, most, 3).filter((v) => v > 0);
  const top_ = Math.max(most, marks.at(-1) ?? most);
  const half = (height - top - bottom) / 2, mid = top + half;
  const up = (v: number) => (v / top_) * half;
  const band = (width - left - right) / rows.length, col = band * 0.66;
  const grid = marks.map((v) => `<line class="viz-grid" x1="${left}" x2="${width - right}" y1="${n1(mid - up(v))}" y2="${n1(mid - up(v))}"/><text class="viz-tick" x="${left - 6}" y="${n1(mid - up(v))}" dy=".35em" text-anchor="end">${count(v)}</text><line class="viz-grid" x1="${left}" x2="${width - right}" y1="${n1(mid + up(v))}" y2="${n1(mid + up(v))}"/><text class="viz-tick" x="${left - 6}" y="${n1(mid + up(v))}" dy=".35em" text-anchor="end">${count(v)}</text>`).join("");
  const label = (key: string) => rows.find((r) => r.key === key)?.label ?? key;
  const cols = rows.map((r, i) => {
    const x = left + i * band + (band - col) / 2, cx = x + col / 2;
    const tip = `${label(r.key)}${r.partial ? " (partial year)" : ""}\n${options.upName}: ${count(r.up)}\n${options.downName}: ${count(r.down)}`;
    const show = options.valueKeys?.includes(r.key);
    const fillUp = r.partial ? ` fill="url(#hatch-up-${options.id})"` : "", fillDown = r.partial ? ` fill="url(#hatch-dn-${options.id})"` : "";
    const upClass = r.partial ? "viz-partial-up" : "viz-up", downClass = r.partial ? "viz-partial-down" : "viz-down";
    return `<g class="viz-row" tabindex="0" role="img" aria-label="${html(tip.replaceAll("\n", ", "))}" data-tip="${html(tip)}"><title>${html(tip.replaceAll("\n", " · "))}</title><rect class="viz-hit" x="${n1(left + i * band)}" y="${top}" width="${n1(band)}" height="${n1(half * 2)}"/><rect class="${upClass}" x="${n1(x)}" y="${n1(mid - up(r.up))}" width="${n1(col)}" height="${n1(up(r.up))}"${fillUp}/><rect class="${downClass}" x="${n1(x)}" y="${n1(mid)}" width="${n1(col)}" height="${n1(up(r.down))}"${fillDown}/>${show ? `<text class="viz-value" x="${n1(cx)}" y="${n1(mid - up(r.up) - 5)}" text-anchor="middle">${count(r.up)}</text><text class="viz-value" x="${n1(cx)}" y="${n1(mid + up(r.down) + 13)}" text-anchor="middle">${count(r.down)}</text>` : ""}</g><text class="viz-tick" x="${n1(cx)}" y="${height - 6}" text-anchor="middle">${html(r.label)}</text>`;
  }).join("");
  const hatch = (kind: "up" | "dn", line: string) => `<pattern id="hatch-${kind}-${options.id}" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="viz-hatch-bg" width="4" height="4"/><line class="${line}" x1="0" y1="0" x2="0" y2="4"/></pattern>`;
  const svg = `<svg viewBox="0 0 ${width} ${height}" role="group" aria-label="${html(options.name)}"><defs>${hatch("up", "viz-hatch-up")}${hatch("dn", "viz-hatch-down")}</defs>${grid}<text class="viz-tick" x="${left - 6}" y="10" text-anchor="end">▲ ${html(options.upName)}</text><text class="viz-tick" x="${left - 6}" y="${height - bottom + 4}" text-anchor="end">▼ ${html(options.downName)}</text><line class="viz-axis" x1="${left}" x2="${width - right}" y1="${n1(mid)}" y2="${n1(mid)}"/>${cols}</svg>`;
  return `<div class="viz-scroll"><div>${svg}</div></div>`;
}

const monthKeys = (from: string, to: string) => {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number) as [number, number];
  const [ty, tm] = to.split("-").map(Number) as [number, number];
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, "0")}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
};
const monthLabel = (key: string) => `${months[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

/** A count by month as a step line from change points, ended-per-month ticks under the axis and dotted policy rules. */
function stepChart(points: [string, number][], options: {
  name: string; from: string; to: string; drops?: [string, number][]; marks?: { key: string; label?: string; title: string }[]; height?: number;
}) {
  const keys = monthKeys(options.from, options.to);
  if (keys.length < 3) return "";
  const sorted = [...points].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  let at = 0, current = 0;
  const values = keys.map((key) => { while (at < sorted.length && sorted[at]![0] <= key) current = sorted[at++]![1]; return current; });
  const width = 680, height = options.height ?? 250, left = 40, right = 46, top = 34, bottom = 42;
  const plotH = height - top - bottom, plotW = width - left - right, axisY = top + plotH;
  const most = Math.max(1, ...values);
  const marks = ticks(0, most, 4);
  const yMax = Math.max(most, marks.at(-1) ?? most);
  const x = (i: number) => left + (i / (keys.length - 1)) * plotW;
  const y = (v: number) => top + (1 - v / yMax) * plotH;
  const grid = marks.map((v) => `<line class="${v === 0 ? "viz-axis" : "viz-grid"}" x1="${left}" x2="${left + plotW}" y1="${n1(y(v))}" y2="${n1(y(v))}"/><text class="viz-tick" x="${left - 6}" y="${n1(y(v))}" dy=".35em" text-anchor="end">${count(v)}</text>`).join("");
  const years = keys.map((k, i) => [k, i] as const).filter(([k]) => k.endsWith("-01"));
  const every = Math.max(1, Math.ceil(years.length / 7));
  const yearTicks = years.filter((_, i) => i % every === 0).map(([k, i]) => `<text class="viz-tick" x="${n1(x(i))}" y="${height - 4}" text-anchor="middle">${k.slice(0, 4)}</text>`).join("");
  let path = `M${n1(x(0))},${n1(y(values[0]!))}`;
  for (let i = 1; i < keys.length; i++) path += `H${n1(x(i))}V${n1(y(values[i]!))}`;
  const area = `<path class="viz-area" d="${path}V${n1(axisY)}H${n1(x(0))}Z"/>`;
  const index = new Map(keys.map((k, i) => [k, i]));
  const drops = (options.drops ?? []).filter(([k, v]) => index.has(k) && v > 0);
  const mostDrop = Math.max(1, ...drops.map(([, v]) => v));
  const dropMarks = drops.map(([k, v]) => {
    const i = index.get(k)!, len = 4 + 18 * Math.sqrt(v / mostDrop);
    return `<line class="viz-drop" x1="${n1(x(i))}" x2="${n1(x(i))}" y1="${n1(axisY + 3)}" y2="${n1(axisY + 3 + len)}"><title>${html(`${monthLabel(k)}: ${count(v)} ended`)}</title></line>`;
  }).join("");
  // Milestone labels sit in two tiers so neighbours do not collide.
  let lastX = -Infinity, tier = 0;
  const rules = (options.marks ?? []).filter((m) => index.has(m.key)).map((m) => {
    const mx = x(index.get(m.key)!);
    if (m.label) { tier = mx - lastX < 70 ? 1 - tier : 0; lastX = mx; }
    const ly = tier ? 24 : 12;
    return `<g><title>${html(m.title)}</title><line class="viz-milestone" x1="${n1(mx)}" x2="${n1(mx)}" y1="${m.label ? ly + 3 : top}" y2="${n1(axisY)}"/>${m.label ? `<text class="viz-tick viz-ref-name" x="${n1(mx)}" y="${ly}" text-anchor="middle">${html(m.label)}</text>` : ""}</g>`;
  }).join("");
  const last = values.length - 1;
  const end = `<circle class="viz-end" cx="${n1(x(last))}" cy="${n1(y(values[last]!))}" r="4.5"/><text class="viz-value" x="${n1(x(last) + 9)}" y="${n1(y(values[last]!))}" dy=".35em">${count(values[last]!)}</text>`;
  const dropAt = new Map(drops);
  const step = plotW / (keys.length - 1);
  const hits = keys.map((k, i) => {
    if (i % 3 !== 0 && i !== last) return "";
    const ended = [0, 1, 2].reduce((s, d) => s + (dropAt.get(keys[i - d] ?? "") ?? 0), 0);
    const tip = `${monthLabel(k)}\nActive: ${count(values[i]!)}${options.drops ? `\nEnded in the 3 months to here: ${count(ended)}` : ""}`;
    return `<rect class="viz-hit" tabindex="0" role="img" aria-label="${html(tip.replaceAll("\n", ", "))}" x="${n1(x(i) - step * 1.5)}" y="${top}" width="${n1(step * 3)}" height="${n1(plotH)}" data-tip="${html(tip)}" data-cross="${n1(x(i))}"><title>${html(tip.replaceAll("\n", " · "))}</title></rect>`;
  }).join("");
  return `<div class="viz-scroll"><div><svg viewBox="0 0 ${width} ${height}" role="group" aria-label="${html(options.name)}">${grid}${yearTicks}${rules}<g class="viz-series viz-s1">${area}<path class="viz-line viz-step" d="${path}"/>${end}</g>${dropMarks}<line class="viz-cross" x1="0" x2="0" y1="${top}" y2="${n1(axisY)}" hidden/>${hits}</svg></div></div>`;
}

type StripDot = { id: string; value: number; tip: string; tone: "a" | "b" | "c"; diamond?: boolean; open?: boolean; href?: string; note?: string };

/** Values on one linear scale in labelled lanes; dots stack upward where they collide; only the notes given are written. */
function dotStrip(lanes: { name: string; note: string; dots: StripDot[] }[], options: {
  min: number; max: number; name: string; ticks: number[]; refs: { value: number; label: string; main: boolean }[];
}) {
  const shown = lanes.filter((l) => l.dots.length);
  if (!shown.length) return "";
  const width = 680, left = 150, right = 8, top = 34, r = 4.2, gap = 2 * r + 1.5, laneMin = 46;
  const x = (v: number) => left + ((Math.min(Math.max(v, options.min), options.max) - options.min) / (options.max - options.min)) * (width - left - right);
  let y0 = top;
  const parts: string[] = [];
  for (const lane of shown) {
    const placed: { x: number; level: number }[] = [];
    const dots = [...lane.dots].sort((p, q) => p.value - q.value).map((d) => {
      const dx = x(d.value);
      let level = 0;
      while (placed.some((p) => p.level === level && Math.abs(p.x - dx) < gap)) level++;
      placed.push({ x: dx, level });
      return { d, dx, level };
    });
    const levels = Math.max(1, ...dots.map((d) => d.level + 1));
    const laneH = Math.max(laneMin, 26 + levels * gap);
    const base = y0 + laneH - 9;
    // Notes merge when they would overlap, and sit at the top of the lane.
    const notes: { x: number; text: string }[] = [];
    for (const { d, dx } of dots.filter((p) => p.d.note)) {
      const prev = notes.at(-1);
      if (prev && dx - prev.x < (prev.text.length * 5.6) / 2 + (d.note!.length * 5.6) / 2 + 6) { prev.text += " · " + d.note; prev.x = (prev.x + dx) / 2; }
      else notes.push({ x: dx, text: d.note! });
    }
    const noteMarks = notes.map((note) => {
      const room = note.text.length * 5.6 / 2;
      const nx = Math.min(Math.max(note.x, left + room), width - right - room);
      return `<text class="viz-note" x="${n1(nx)}" y="${n1(y0 + 13)}" text-anchor="middle">${html(note.text)}</text>`;
    }).join("");
    const marks = dots.map(({ d, dx, level }) => {
      const cy = base - level * gap;
      const shape = d.diamond
        ? `<path class="viz-sdot viz-dot-${d.tone}${d.open ? " is-open" : ""}" d="M${n1(dx)},${n1(cy - r - 1)}l${r + 1},${r + 1}l${-(r + 1)},${r + 1}l${-(r + 1)},${-(r + 1)}Z"/>`
        : `<circle class="viz-sdot viz-dot-${d.tone}${d.open ? " is-open" : ""}" cx="${n1(dx)}" cy="${n1(cy)}" r="${r}"/>`;
      const inner = `<title>${html(d.tip.replaceAll("\n", " · "))}</title>${shape}`;
      return d.href ? `<a href="${html(d.href)}" data-tip="${html(d.tip)}" aria-label="${html(d.tip.replaceAll("\n", ", "))}">${inner}</a>`
        : `<g tabindex="0" role="img" aria-label="${html(d.tip.replaceAll("\n", ", "))}" data-tip="${html(d.tip)}">${inner}</g>`;
    }).join("");
    parts.push(`<line class="viz-lane${y0 === top ? " is-top" : ""}" x1="0" x2="${width}" y1="${n1(y0)}" y2="${n1(y0)}"/><text class="viz-lane-name" x="0" y="${n1(y0 + 15)}">${html(lane.name)}</text><text class="viz-tick" x="0" y="${n1(y0 + 29)}">${html(lane.note)}</text>${noteMarks}${marks}`);
    y0 += laneH;
  }
  const height = y0 + 26;
  const grid = options.ticks.map((v) => `<line class="viz-grid" x1="${n1(x(v))}" x2="${n1(x(v))}" y1="${top}" y2="${n1(y0)}"/><text class="viz-tick" x="${n1(x(v))}" y="${n1(y0 + 16)}" text-anchor="middle">${v}%</text>`).join("");
  const refs = options.refs.map((ref) => `<line class="viz-ref${ref.main ? " is-main" : " is-alt"}" x1="${n1(x(ref.value))}" x2="${n1(x(ref.value))}" y1="${top - 6}" y2="${n1(y0)}"/><text class="viz-tick viz-ref-name" x="${n1(x(ref.value) + (ref.main ? 4 : -4))}" y="${top - 10}" text-anchor="${ref.main ? "start" : "end"}">${html(ref.label)}</text>`).join("");
  return `<div class="viz-scroll"><div><svg viewBox="0 0 ${width} ${n1(height)}" role="group" aria-label="${html(options.name)}">${grid}${refs}${parts.join("")}</svg></div></div>`;
}

// ---- the sections

// Older releases have only the date-status counts. A reversed record can be future or ended.
function contractBreakdown(row: Row) {
  const network = obj(row.contract_network);
  return num(network.dates_out_of_order) === undefined
    ? `All records by date status, including any reversed dates · ${known(row.contracts_ended)} ended · ${known(row.contracts_future)} not yet started`
    : `${known(network.ended)} ended · ${known(network.future)} not yet started · ${known(network.dates_out_of_order)} excluded for reversed dates`;
}

function band(overview: Row, state: State) {
  const b = obj(overview.band);
  const counties = list(overview.counties);
  const c = state.county ? counties.find((x) => x.county_fips === state.county) : undefined;
  const monthly = obj(overview.monthly_active_contracts);
  const all = pairs(monthly.all), hosp = new Map(pairs(monthly.hospitals));
  const bySplit = (key: string, v: number) => state.entity === "hospital" ? hosp.get(key) ?? 0 : state.entity === "other" ? v - (hosp.get(key) ?? 0) : v;
  const sum = (field: string) => counties.reduce((s, x) => s + (num(x[field]) ?? 0), 0);
  const tiles: { label: string; value: string; trend?: (number | null)[]; trendName?: string; change?: string; note: string }[] = [];

  // Participating registrations.
  const byYear = series(obj((c ?? b).participating_by_year));
  if (state.entity === "all") {
    const value = num(c ? c.participating : b.participating) ?? 0;
    const last = byYear.at(-1), prior = byYear.at(-2);
    tiles.push({ label: "Participating registrations", value: count(value), trend: byYear.map(([, v]) => v),
      trendName: `Participating sites by year, ${byYear[0]?.[0] ?? ""}–${last?.[0] ?? ""}`,
      change: prior ? changeFrom(value, prior[1], `end of ${prior[0]}`) : undefined,
      note: `${count(num(c ? c.registrations : b.registrations) ?? 0)} registrations in OPAIS` });
  } else {
    const field = state.entity === "hospital" ? "participating_hospital_sites" : "participating_other";
    const value = c ? num(c[field]) ?? 0 : sum(field);
    tiles.push({ label: state.entity === "hospital" ? "Participating hospital sites" : "Other participating registrations",
      value: count(value), note: `of ${count(num(c ? c.participating : b.participating) ?? 0)} participating registrations` });
  }

  // Contracts and distinct addresses are different units.
  if (c) {
    tiles.push({ label: "Active pharmacy contracts", value: count(num(c.contracts_active) ?? 0),
      note: `${num(c.pharmacies_active) !== undefined ? `at ${count(num(c.pharmacies_active)!)} pharmacy addresses · ` : ""}${contractBreakdown(c)}${state.entity !== "all" ? " · all covered entities" : ""}` });
  } else if (state.entity === "all") {
    const jan = series(b.contracts_active_each_january);
    const value = num(b.contracts_active) ?? 0;
    const pharmacies = num(obj(overview.region).pharmacies_active);
    tiles.push({ label: "Active pharmacy contracts", value: count(value), trend: jan.map(([, v]) => v),
      trendName: `Active contracts each January, ${jan[0]?.[0] ?? ""}–${jan.at(-1)?.[0] ?? ""}`,
      change: changeFrom(value, num(b.contracts_jan2025), "Jan 2025"),
      note: `${pharmacies !== undefined ? `at ${count(pharmacies)} distinct pharmacy addresses · ` : ""}${contractBreakdown(b)}` });
  } else {
    const jan = all.filter(([k]) => k.endsWith("-01") && k >= "2014-01").map(([k, v]) => [k, bySplit(k, v)] as const);
    const last = all.at(-1);
    const value = last && hosp.has(last[0]) ? bySplit(last[0], last[1]) : undefined;
    const before = jan.find(([k]) => k === "2025-01");
    tiles.push({ label: state.entity === "hospital" ? "Active pharmacy contracts, hospitals" : "Active pharmacy contracts, health centers and grantees",
      value: known(value), trend: jan.map(([, v]) => v), trendName: "Active contracts each January",
      change: before && value !== undefined ? changeFrom(value, before[1], "Jan 2025") : undefined,
      note: last && value !== undefined ? `of ${count(last[1])} active contracts on ${when(last[0] + "-01")}` : "Monthly split unavailable" });
  }

  // Medicaid carve-in listings.
  const carve = series(b.medicaid_carve_in_by_quarter);
  if (c) {
    const latest = obj(c.medicaid_carve_in_latest);
    tiles.push({ label: "Listed for Medicaid billing", value: `${count(num(latest.registrations) ?? 0)} of ${count(num(c.participating) ?? 0)}`,
      note: `participating sites, ${quarterName(str(latest.quarter))} list` });
  } else if (carve.length) {
    const [lastKey, lastValue] = carve.at(-1)!;
    // The share of participating sites, not a count over time: two quarterly lists do not show a change in practice (D221).
    tiles.push({ label: "Listed for Medicaid billing", value: `${count(num(b.medicaid_carve_in_latest) ?? lastValue)} of ${count(num(b.participating) ?? 0)}`,
      note: `participating sites, ${when(lastKey)} list` });
  }

  // HRSA audits.
  const audits = obj(overview.audits);
  const fy = series(audits.by_fy ?? b.audit_by_fy);
  if (c) {
    tiles.push({ label: "HRSA audits linked", value: count(num(c.audits) ?? 0), note: `of ${count(num(audits.count ?? b.audits) ?? 0)} in the nine counties` });
  } else {
    // One to six audits a year: too few for a yearly trend, so none is drawn.
    const lastYear = Number(fy.at(-1)?.[0] ?? 0);
    tiles.push({ label: "HRSA audits linked", value: count(num(audits.count ?? b.audits) ?? 0),
      change: fy.length ? `${count(fy.at(-1)![1])} in FY${lastYear}` : undefined,
      note: `${count(num(audits.no_adverse_finding ?? b.audits_no_adverse_finding) ?? 0)} with no adverse finding` });
  }
  // Filtered totals still need their denominators. Move secondary breakdowns out of the headline figures.
  const figures = figureBand(tiles.map(t => t.change ? { ...t, note: undefined } : t));
  const breakdown = tiles.filter(t => t.change).map(t => `<dt>${html(t.label)}</dt><dd>${html(t.note)}</dd>`).join("");
  return { figures, breakdown: breakdown ? `<dl>${breakdown}</dl>` : "" };
}

function countySection(overview: Row, state: State) {
  const b = obj(overview.band), region = obj(overview.region);
  const counties = list(overview.counties).sort((p, q) => (num(q.participating) ?? 0) - (num(p.participating) ?? 0));
  if (!counties.length) return "";
  const shown = state.county ? counties.filter((c) => c.county_fips === state.county) : counties;
  const siteField = state.entity === "hospital" ? "participating_hospital_sites" : state.entity === "other" ? "participating_other" : "participating";
  const map = countyMap(counties.map((c) => ({ fips: str(c.county_fips), name: str(c.county), value: num(c.per_100k) ?? null, href: pageUrl(state, { county: str(c.county_fips) }) })),
    { name: "Participating 340B sites per 100K residents by county", caption: "Participating 340B sites per 100K residents." });
  const firstYear = series(obj(counties[0]!.participating_by_year))[0]?.[0] ?? "", lastYear = series(obj(counties[0]!.participating_by_year)).at(-1)?.[0] ?? "";
  const hasNetwork = num(obj(b.contract_network).ended) !== undefined
    && counties.every(c => num(obj(c.contract_network).ended) !== undefined);
  const ends = (r: Row) => hasNetwork
    ? `<td class="num">${known(obj(r.contract_network).ended)}</td><td class="num">${known(obj(r.contract_network).dates_out_of_order)}</td>`
    : `<td class="num">${known(r.contracts_ended)}</td>`;
  const rows = shown.map((c) => {
    const name = str(c.county) || countyNames[str(c.county_fips)] || str(c.county_fips);
    const trend = series(obj(c.participating_by_year)).map(([, v]) => v);
    return `<tr${c.county_fips === state.county ? ' aria-current="true"' : ""}><th scope="row">${a(pageUrl(state, { county: str(c.county_fips) }), name)}</th><td class="num">${count(num(c[siteField]) ?? 0)}</td><td class="num">${count(num(c.contracts_active) ?? 0)}</td><td class="num">${count(num(c.participating_hospital_sites) ?? 0)} · ${count(num(c.participating_other) ?? 0)}</td><td class="num">${known(c.parent_hospitals)} · ${known(c.parent_other_entities)}</td>${ends(c)}<td class="spark-cell">${sparkline(trend, `${name} participating sites ${firstYear}–${lastYear}`)}</td></tr>`;
  }).join("");
  const sum = (field: string) => counties.reduce((s, c) => s + (num(c[field]) ?? 0), 0);
  const parentTotal = (key: string) => counties.every((c) => num(c[key]) !== undefined) ? count(sum(key)) : "—";
  const total = `<tr class="is-total"><th scope="row">${state.county ? a(pageUrl(state, { county: undefined }), "Nine counties") : "Nine counties"}</th><td class="num">${count(state.entity === "all" ? num(b.participating) ?? sum("participating") : sum(siteField))}</td><td class="num">${count(num(b.contracts_active) ?? sum("contracts_active"))}</td><td class="num">${count(sum("participating_hospital_sites"))} · ${count(sum("participating_other"))}</td><td class="num">${parentTotal("parent_hospitals")} · ${parentTotal("parent_other_entities")}</td>${ends(b)}<td></td></tr>`;
  const sitesHead = state.entity === "hospital" ? "Participating hospital sites" : state.entity === "other" ? "Other participating sites" : "Participating sites";
  const ledger = `<div class="table-scroll" tabindex="0" role="region" aria-label="340B by county"><table class="data-table county-ledger"><caption class="sr-only">Participating 340B sites and pharmacy contracts by county</caption><thead><tr><th scope="col">County</th><th class="num" scope="col">${sitesHead}</th><th class="num" scope="col">Active pharmacy contracts</th><th class="num" scope="col">Hospital sites · other sites</th><th class="num" scope="col">Hospital parents · other registration IDs</th><th class="num" scope="col">Ended contracts</th>${hasNetwork ? '<th class="num" scope="col">Reversed dates</th>' : ""}<th scope="col">${html(firstYear)}–${html(lastYear)}</th></tr></thead><tbody>${rows}${total}</tbody></table></div>`;
  // One ledger line: where pharmacies serve mostly entities from outside the region.
  const pick = state.county ? shown[0] : [...counties].sort((p, q) => (num(q.outside_contracts_active_here) ?? 0) - (num(p.outside_contracts_active_here) ?? 0))[0];
  const site = obj(pick?.outside_top_site), mail = site.mail_order === true && (num(site.active) ?? 0) >= 100;
  const outsideHere = num(pick?.outside_contracts_active_here) ?? 0;
  const line = pick ? `<p class="p340b-line">Contracts count under the county of the registration on each contract, including child sites. ${hasNetwork ? "Reversed dates are excluded from network counts." : "Ended counts include any reversed dates in this export."} ${html(str(pick.county))} entities hold <strong>${count(num(pick.contracts_active) ?? 0)}</strong> active contracts${num(pick.pharmacies_active) !== undefined ? ` at ${count(num(pick.pharmacies_active)!)} pharmacy addresses` : ""}; <strong>${count(outsideHere)}</strong> active contracts from entities registered outside the region use pharmacies there${mail ? `, <strong>${count(num(site.active) ?? 0)}</strong> of them at one mail-order site (${html(titleCase(str(site.name)))}, ${html(titleCase(str(site.city)))}, ${html(str(site.state))})` : ""}${!state.county && num(region.outside_active) !== undefined ? `. ${count(num(region.outside_active)!)} across the nine counties${num(region.outside_pharmacies_active) !== undefined ? `, at ${count(num(region.outside_pharmacies_active)!)} pharmacy addresses` : ""}` : ""}.${sum("sites_of_outside_hospitals") ? ` ${count(state.county ? num(pick.sites_of_outside_hospitals) ?? 0 : sum("sites_of_outside_hospitals"))} registered hospital sites here belong to hospitals elsewhere.` : ""}</p>` : "";
  const scope = `OPAIS export of ${html(when(str(overview.as_of)))} · ${a(`${api}/340b${state.county ? `?county=${state.county}` : ""}`, "JSON")}`;
  const units = `<p class="p340b-line">Hospital parents are participating registrations with no parent. Other registrations count once per parent ID in each county, or by 340B registration ID if no parent is listed. One organization can hold several IDs.</p>`;
  return section("Covered entities by county", scope, `<div class="side-pair is-map">${map}${ledger}</div>${units}${line}${volumeLine()}`, "counties");
}

/** The one payment for 2018 to 2022 has a table of its own: it is not a current count (D220). */
function remedySection(overview: Row, state: State) {
  const review = obj(overview.remedy_review);
  const rows = list(review.by_county);
  if (!rows.length) return "";
  const shown = state.county ? rows.filter((r) => r.county_fips === state.county) : rows;
  const body = shown.map((r) => [a(pageUrl(state, { county: str(r.county_fips) }), str(r.county)), count(num(r.hospitals_paid) ?? 0), money(num(r.usd) ?? 0)]);
  if (!state.county) body.push(["Nine counties", count(sum(rows, "hospitals_paid")), money(num(review.total_usd) ?? sum(rows, "usd"))]);
  const period = `${when(str(review.period_start))} to ${when(str(review.period_end))}`;
  const scope = `Medicare payment for 340B drugs bought ${html(period)} · ${externalLink(str(review.source_url), "CMS-1793-F")}`;
  const line = `<p class="p340b-line"><strong>${count(num(review.hospitals_paid) ?? 0)}</strong> of ${count(num(review.hospitals_listed) ?? 0)} listed hospitals were paid more than $0 · <strong>${money(num(review.total_usd) ?? 0)}</strong> in all, paid once. It includes hospitals that no longer take part.</p>`;
  return section(str(review.heading) || "One payment for 2018 to 2022", scope,
    `${openTable("One payment for 2018 to 2022 by county", ["County", "Hospitals paid", "Payment (USD)"], body, [1, 2])}${line}${comparisons(overview)}`, "remedy");
}
const sum = (rows: Row[], field: string) => rows.reduce((s, r) => s + (num(r[field]) ?? 0), 0);

function yearSection(overview: Row) {
  const y = obj(overview.by_year);
  const years = numbers(y.years);
  if (years.length < 2) return "";
  const partial = num(y.partial_year);
  const asOf = str(overview.as_of);
  const label = (year: number, i: number) => i === 0 || i === years.length - 1 || year % 5 === 0 ? String(year) : "’" + String(year).slice(2);
  const rowsFor = (up: number[], down: number[]) => years.map((year, i) => ({ key: String(year), label: label(year, i), up: up[i] ?? 0, down: down[i] ?? 0, partial: year === partial }));
  const valueKeys = (rows: { key: string; up: number; partial?: boolean }[]) => {
    const complete = rows.filter((r) => !r.partial);
    const latest = complete.at(-1);
    const peak = complete.filter((r) => r !== latest).sort((p, q) => q.up - p.up)[0];
    return [latest?.key, peak && latest && peak.up > latest.up * 0.8 ? peak.key : undefined].filter((k): k is string => Boolean(k));
  };
  const contracts = rowsFor(numbers(y.contracts_begun), numbers(y.contracts_ended));
  const registrations = rowsFor(numbers(y.registrations_started), numbers(y.registrations_ended));
  const partialNote = partial ? ` ${partial} (hatched) runs through ${when(asOf).replace(/, \d{4}$/, "")}.` : "";
  const future = num(y.future_contracts);
  const firstEnd = str(y.first_contract_end);
  const coverage = firstEnd ? ` The first end date in this export is ${when(firstEnd)}. Earlier zeros mean no ends appear in the export.`
    : " The registry can omit earlier contracts. A zero means no matching records in this export.";
  const c = figure("columns", divergingColumns(contracts, { name: "Pharmacy contracts begun and ended by year", id: "contracts", upName: "began", downName: "ended", valueKeys: valueKeys(contracts) }),
    `Pharmacy contracts.${partialNote}${coverage}${future ? ` ${count(future)} contracts not yet started are not drawn.` : ""}`, "viz-end-first");
  const r = figure("columns", divergingColumns(registrations, { name: "Registrations started and ended by year", id: "registrations", upName: "started", downName: "ended", valueKeys: valueKeys(registrations).slice(0, 1), height: 170 }),
    `Registrations.${partialNote}`, "viz-end-first");
  const reasons = pairs(overview.termination_reasons);
  const side = reasons.length ? `<div class="side-col"><p class="side-label">Why registrations ended</p>${meters(reasons.slice(0, 7), "Why registrations ended")}${reasons.length > 7 ? `<p class="side-note">${reasons.length - 7} more reasons, ${count(reasons.slice(7).reduce((s, [, v]) => s + v, 0))} registrations; all in the table below.</p>` : ""}</div>` : "";
  const data = table("Same data as a table", ["Year", "Contracts began", "Contracts ended", "Registrations started", "Registrations ended"],
    years.map((year, i) => [String(year) + (year === partial ? " (partial)" : ""), count(contracts[i]!.up), count(contracts[i]!.down), count(registrations[i]!.up), count(registrations[i]!.down)]), [1, 2, 3, 4])
    + table("Why registrations ended, all reasons", ["Reason", "Registrations"], reasons.map(([k, v]) => [html(k), count(v)]), [1]);
  return section("Contracts and registrations by year", `Nine-county entities · ${years[0]}–${years.at(-1)}`,
    `<div class="side-pair"><div>${c}${r}</div>${side}</div>${data}`, "by-year");
}

const milestoneLabels: [RegExp, string][] = [
  [/lilly-2020/, "Lilly"], [/hrsa-2021-enforcement/, "HRSA letters"], [/sanofi-v-hhs-2023/, "3rd Cir."], [/pa-act-77/, "PA Act 77"], [/jnj-2026-hospitals/, "J&J"],
];

/** "At the 12% cap" with the low-income patient percentage and the year it is for (D055). */
function capText(cap: Row) {
  const pct = num(cap.patient_pct);
  return `At the 12% cap · low-income patient percentage ${pct !== undefined ? `${pct.toFixed(2)}% (year ended ${when(str(cap.patient_pct_year_end))})` : "not reported"}`;
}

/** The register and the cost report disagree: both figures with their dates (D219). */
function conflictText(name: string, c: Row) {
  const reports = list(c.cost_reports).map((r) => `${pct2(num(r.adjustment_pct) ?? 0)} (year ended ${when(str(r.year_end))})`).join(", ");
  const ends = strings(c.register_termination_date).map(when).join(", ");
  const reason = strings(c.register_reason).join("; ");
  const edited = strings(c.register_last_edit_dates).map(when).join(", ");
  return `<p class="p340b-line"><strong>${html(name)} · The register and the cost report disagree.</strong> Register: registration ends ${html(ends)}${reason ? `, reason “${html(reason)}”` : ""}${edited ? `, last edited ${html(edited)}` : ""}. Cost reports, DSH adjustment: ${html(reports)}; the threshold is 11.75%. No amended cost report or hospital notice was found.</p>`;
}

const registerStatus = (c: Row) => {
  const status = str(c.status);
  const base_ = status === "active" ? "Active in the register" : status === "future" ? "Not yet started" : "Ended";
  const closed = obj(c.store_closed);
  const reports = list(closed.reports).map((r) => `${str(r.publisher)} ${when(str(r.published))}`).join("; ");
  return [base_, c.dates_out_of_order === true ? "reversed dates, excluded from network counts" : "", c.registered_outside === true ? "registered outside" : "", Object.keys(closed).length ? `store closed${reports ? ` (${reports})` : ""}` : ""].filter(Boolean).join(" · ");
};

/** The contracts of the chosen covered entity, active first, with the parent company beside the filed name. */
function contractTable(e: Row, contracts: { status: number; body: Row } | undefined) {
  const items = contracts?.status === 200 ? list(contracts.body.contract_pharmacies) : [];
  if (!items.length) return "";
  // The item list includes contracts with reversed dates. The series total excludes them.
  const cp = obj(e.contract_pharmacies);
  const total = num(cp.total) === undefined ? items.length : num(cp.total)! + (num(cp.dates_out_of_order) ?? 0);
  const rows = items.map((c) => {
    const place = [display(str(c.city)), str(c.state)].filter(Boolean).join(", ");
    const county = str(c.county) ? `${str(c.county)} County` : "Outside the nine counties";
    return [html(display(str(c.pharmacy))) + (str(c.store) ? ` · ${html(str(c.store))}` : ""), html(str(c.parent_company) || "None found"),
      `${html(place)} · ${html(county)}`, html(when(str(c.begin))), str(c.end) ? html(when(str(c.end))) : "—", html(registerStatus(c))];
  });
  const outside = e.registered_outside === true ? " Registered outside the nine counties." : "";
  return `<p class="side-label">Contracts, active first · ${count(items.length)} of ${count(total)}</p>${openTable(`Contracts of ${display(str(e.name))}`,
    ["Filed pharmacy name", "Parent company", "Pharmacy location", "Began", "Ended", "Register status"], rows)}<p class="p340b-line">Active means active in the register.${html(outside)}</p>`;
}

function networkSection(overview: Row, state: State, entity: { status: number; body: Row } | undefined, contracts?: { status: number; body: Row }) {
  const asOf = str(overview.as_of).slice(0, 7);
  const milestones = list(overview.policy_milestones).map((m) => ({
    key: str(m.date).slice(0, 7), title: `${when(str(m.date))}: ${str(m.title)}`,
    label: milestoneLabels.find(([p]) => p.test(str(m.record_id)))?.[1],
  })).filter((m) => m.key && m.label);
  const policyTable = table("Policy dates", ["Date", "Policy", "Where"], list(overview.policy_milestones).map((m) =>
    [html(when(str(m.date))), a(str(m.record_id) ? recordHref(str(m.record_id)) : undefined, str(m.title)), html(str(m.jurisdiction))]));
  const e = entity?.status === 200 ? entity.body : undefined;
  if (state.subject && !e) {
    const message = entity?.status === 300 ? "This identifier names more than one covered entity; choose a hospital in the filter row."
      : "No 340B covered entity has this identifier.";
    return section("Pharmacy contracts", "", `<p class="p340b-empty">${html(message)} ${a(pageUrl(state, { subject: undefined }), "Show the nine-county series")}</p>`, "network");
  }
  if (e) {
    const cp = obj(e.contract_pharmacies);
    const id = str(e.id);
    // One display name per Medicare number; the registry's own spelling stays on a second line (D120).
    const reviewed = hospitalName(str(e.ccn) || id, display(str(e.name) || str(e.id)));
    const name = reviewed.name;
    const changes = pairs(cp.series_monthly);
    const firstKey = changes.find(([, v]) => v > 0)?.[0];
    const from = firstKey ? `${Math.max(2010, Number(firstKey.slice(0, 4)))}-01` : "";
    const profile = e.has_hospital_profile === false ? undefined : hospitalHref(id, state);
    const outsideEntity = e.registered_outside === true;
    const cap = obj(e.dsh_cap), conflict = obj(e.register_conflict);
    const closed = hospitalClosedLabel(str(e.ccn) || id);
    const total = num(cp.total) ?? 0;
    const excluded = num(cp.dates_out_of_order) ?? 0;
    const more = total + excluded > 50;
    const scope = [str(e.ccn) ? `CCN ${html(str(e.ccn))}` : "", closed ? html(closed) : "", reviewed.filedAs ? `Filed as ${html(reviewed.filedAs)}` : "", "active by month",
      a(`${api}/340b/entities/${encodeURIComponent(id).replaceAll("%3A", ":")}/contract-pharmacies?format=csv`, more ? "CSV · first 50" : "CSV"),
      a(`${api}/340b/entities/${encodeURIComponent(id).replaceAll("%3A", ":")}`, "JSON")].filter(Boolean).join(" · ");
    const pages = more ? `<p class="p340b-line">The CSV contains the first 50 of ${count(total + excluded)} records. Follow its Link header for the next page. ${a(`${api}/340b/entities/${encodeURIComponent(id).replaceAll("%3A", ":")}/contract-pharmacies`, "Browse the paged JSON")}</p>` : "";
    const sites = obj(e.sites);
    const regLine = `<p class="p340b-line">${icon("hospital-340b")} ${html(str(e.entity_type_label) || str(e.entity_type))} · registration ${html(registrationLabels[(str(e.status) === "participating" ? "participating" : str(e.status) === "future" ? "future" : "ended") as Registration].toLowerCase())}${outsideEntity ? ` · registered outside the nine counties${str(e.state) ? ` (${html(str(e.state))})` : ""}` : ""}${num(sites.total) ? ` · ${count(num(sites.participating) ?? 0)} participating sites, ${count(num(sites.ended) ?? 0)} ended` : ""}${num(e.dsh_pct) !== undefined ? ` · DSH ${num(e.dsh_pct)!.toFixed(2)}%${Object.keys(cap).length ? ` · ${html(capText(cap))}` : ""}` : ""}${profile ? ` · ${a(profile, "Hospital profile")}` : ""}</p>${Object.keys(conflict).length ? conflictText(display(str(e.name)), conflict) : ""}`;
    if (!total || !from) {
      const message = total ? "No monthly activity to plot for the recorded contracts."
        : excluded ? "The recorded contracts have dates out of order and are excluded from the series." : "No pharmacy contracts on record.";
      return section(`Pharmacy contracts · ${name}`, scope, `<p class="p340b-empty">${message}</p>${regLine}${volumeLine()}${pages}${contractTable(e, contracts)}`, "network");
    }
    const chart = figure("step", stepChart(changes, { name: `Active pharmacy contracts by month, ${name}`, from, to: asOf, drops: series(cp.ends_by_month), marks: milestones }),
      "Active contracts by month. Rust ticks under the axis: contracts ended that month. Dotted rules: policy dates.", "viz-end-first");
    const byCounty = list(cp.by_county).map((c) => [str(c.county) || "Unknown", num(c.active) ?? 0] as [string, number]);
    const filedNames = obj(cp.top_chain_filed_names), filedCount = obj(cp.top_chain_filed_name_count);
    const filedAs = (k: string) => {
      const names = strings(filedNames[k]).map(display), more = (num(filedCount[k]) ?? names.length) - names.length;
      return names.length ? names.join(", ") + (more > 0 ? ` and ${count(more)} more` : "") : "—";
    };
    const companies = pairs(cp.top_chains);
    const rest = (rows: [string, number][], shown: number, what: string) => rows.length > shown
      ? `<p class="side-note">${rows.length - shown} more ${what}, ${count(rows.slice(shown).reduce((t, [, v]) => t + v, 0))} active contracts.</p>` : "";
    const side = `<div class="side-col">${byCounty.length ? `<p class="side-label">Active contracts by pharmacy county</p>${meters(byCounty.slice(0, 7), "Active contracts by pharmacy county")}${rest(byCounty, 7, "counties")}` : ""}${companies.length ? `<p class="side-label">Largest companies, active contracts</p>${openTable("Largest pharmacy companies by active contracts", ["Company", "Filed as", "Active"], companies.slice(0, 5).map(([k, v]) => [html(display(k)), html(filedAs(k)), count(v)]), [2])}` : ""}</div>`;
    const biggest = series(cp.ends_by_month).sort((p, q) => q[1] - p[1])[0];
    const outside = list(cp.by_county).find((c) => c.county_fips === null || c.county_fips === undefined);
    const home = e.county_fips ? list(cp.by_county).find((c) => c.county_fips === e.county_fips) : undefined;
    const line = `<p class="p340b-line"><strong>${count(num(cp.active) ?? 0)}</strong> active · <strong>${count(num(cp.ended) ?? 0)}</strong> ended · <strong>${count(num(cp.future) ?? 0)}</strong> not yet started${home ? ` · ${count(num(home.active) ?? 0)} in ${html(str(home.county))}` : ""}${outside ? `, ${count(num(outside.active) ?? 0)} outside the nine counties` : ""}${num(cp.dates_out_of_order) ? ` · ${count(num(cp.dates_out_of_order)!)} with dates out of order, left out of the series` : ""}${biggest && biggest[1] >= 10 ? ` · most in one month: <strong>${count(biggest[1])}</strong> of ${count(num(cp.ended) ?? 0)} ended in ${html(monthLabel(biggest[0]))}` : ""}</p>`;
    const closedHere = num(cp.closed_stores_listed) ?? 0;
    const closedLine = closedHere ? `<p class="p340b-line"><strong>${count(closedHere)}</strong> active contracts are at stores that have closed.</p>` : "";
    return section(`Pharmacy contracts · ${name}`, scope, `<div class="side-pair"><div>${chart}</div>${side}</div>${line}${closedLine}${regLine}${volumeLine()}${pages}${contractTable(e, contracts)}${policyTable}`, "network");
  }
  // No entity chosen: the nine-county series held in the overview row.
  const monthly = obj(overview.monthly_active_contracts);
  const all = pairs(monthly.all), hosp = new Map(pairs(monthly.hospitals));
  const points = all.map(([k, v]) => [k, state.entity === "hospital" ? hosp.get(k) ?? 0 : state.entity === "other" ? v - (hosp.get(k) ?? 0) : v] as [string, number]);
  const firstKey = points.find(([, v]) => v > 0)?.[0];
  if (!firstKey || !asOf) return "";
  const from = `${Math.max(2010, Number(firstKey.slice(0, 4)))}-01`;
  const who = state.entity === "hospital" ? "hospitals" : state.entity === "other" ? "health centers and grantees" : "all covered entities";
  const chart = figure("step", stepChart(points, { name: `Active pharmacy contracts by month, nine-county ${who}`, from, to: asOf, marks: milestones }),
    `Active contracts on the first of each month, ${who} registered in the nine counties. Dotted rules: policy dates. Choose a hospital in the filter row for its network.`, "viz-end-first");
  const counties = list(overview.counties).map((c) => [str(c.county), num(c.contracts_active) ?? 0] as [string, number]).sort((p, q) => q[1] - p[1]);
  const countyLabel = state.entity === "all" ? "Active contracts by entity county" : "Active contracts by county, all entity types";
  const side = `<div class="side-col"><p class="side-label">${countyLabel}</p>${meters(counties, countyLabel)}</div>`;
  const b = obj(overview.band), region = obj(overview.region);
  const line = `<p class="p340b-line">${state.entity === "all" ? "" : "Across all entity types, "}<strong>${count(num(b.contracts_active) ?? 0)}</strong> active · ${html(contractBreakdown(b))}${num(region.outside_active) !== undefined ? ` · ${count(num(region.outside_active)!)} more active contracts from entities registered outside the region use pharmacies here` : ""}</p>`;
  return section("Pharmacy contracts by month", `Nine counties · ${html(who)}`, `<div class="side-pair"><div>${chart}</div>${side}</div>${line}${volumeLine()}${policyTable}`, "network");
}

const laneNames: Record<string, string> = { participating: "Participating", ended: "Registration ended", none: "Not in the export" };

function dshSection(dsh: { status: number; body: Row } | undefined, state: State) {
  if (state.entity === "other") return "";
  const body = dsh?.status === 200 ? dsh.body : undefined;
  if (!body) return "";
  const lanes = obj(body.lanes);
  const rules = list(body.rules);
  const main = rules.map((r) => num(r.threshold_pct)).find((v) => v !== undefined && v > 10) ?? 11.75;
  const alt = rules.map((r) => num(r.threshold_pct)).find((v) => v !== undefined && v < 10) ?? 8;
  const inCounty = (r: Row) => !state.county || r.county_fips === state.county;
  const statusOf = (r: Row, lane: string) => lane === "participating" && r.status === "future" ? "future" : lane;
  const wanted = (r: Row, lane: string) => state.registration === "all" || statusOf(r, lane) === state.registration;
  const rows = (lane: string) => [...list(lanes[lane]), ...(lane === "participating" ? list(lanes.future) : [])].filter((r) => inCounty(r) && wanted(r, lane) && num(r.dsh_pct) !== undefined);
  const statusText = (r: Row, lane: string) => {
    const s = statusOf(r, lane);
    return s === "future" ? `not yet started (starts ${when(str(r.start))})` : s === "ended" ? `ended${str(r.termination_reason) ? ` (${str(r.termination_reason)})` : ""}` : s === "none" ? lower1(str(r.status_label) || state.notInExport || "Not in the current export") : "participating";
  };
  const dotsFor = (lane: string) => rows(lane).map((r) => {
    const v = num(r.dsh_pct)!, s = statusOf(r, lane), rrc = r.rrc_or_sch === true, name = display(str(r.name));
    const noteworthy = (lane !== "none" && rrc && v < main) || lane === "ended" || (lane === "none" && v > main && r.at_cap !== true);
    return {
      id: str(r.id), value: v, diamond: rrc, open: s === "future", tone: lane === "ended" ? "b" : lane === "none" ? "c" : "a",
      href: hospitalHref(str(r.id), state), note: noteworthy ? `${shortName(str(r.name))} ${v.toFixed(2)}` : undefined,
      tip: `${name}\nDSH ${v.toFixed(2)}%${obj(r.cap) && Object.keys(obj(r.cap)).length ? " · at the 12% cap" : ""} · cost report ending ${when(str(r.period_end))}\n340B: ${statusText(r, lane)}${rrc ? " · rural referral or sole community hospital" : ""}`,
    } satisfies StripDot;
  });
  const laneOrder = ["participating", "ended", "none"];
  const strip = laneOrder.map((lane) => { const dots = dotsFor(lane); return { name: laneNames[lane]!, note: `${dots.length} ${dots.length === 1 ? "hospital" : "hospitals"}`, dots }; });
  const drawn = strip.reduce((s, l) => s + l.dots.length, 0);
  const counts = obj(body.counts);
  const scope = `Latest cost report · Wkst E-A line 33 · ${a(`${api}/340b/dsh`, "JSON")}`;
  if (!drawn) {
    return section("DSH adjustment and the 340B threshold", scope, `<p class="p340b-empty">No hospital with a line 33 value for this selection.</p>`, "dsh");
  }
  const chart = figure("dots", dotStrip(strip, {
    min: 0, max: 40, ticks: [0, 5, 10, 15, 20, 25, 30, 35, 40], name: "Medicare DSH adjustment percentage by hospital against the 340B thresholds",
    refs: [{ value: alt, label: `${alt}% RRC, SCH`, main: false }, { value: main, label: `${main}% DSH`, main: true }],
  }), `Latest cost report, Worksheet E-A line 33. Diamond: rural referral or sole community hospital (${alt}% test). Open: registration not yet started. ${count(num(counts.ccns_with_line33) ?? drawn)} of ${count(num(counts.ccns) ?? drawn)} roster CCNs report a percentage; ${count(num(body.at_cap) ?? 0)} report exactly ${n1(num(body.cap_pct) ?? 12).replace(/^(\d+)$/, "$1.00")}%, Medicare's cap.`);
  const range = numbers(body.near_range_pct);
  const noRegistration = new Map(list(lanes.none).map((r) => [str(r.ccn), str(r.status_label)] as const));
  const near = list(body.near_threshold).filter((r) => inCounty(r) && (state.registration === "all" || r.status === state.registration));
  const nearTable = near.length ? `<div class="side-col"><p class="side-label">Near the line${range.length === 2 ? ` · ${range[0]}–${range[1]}%` : ""}</p><table class="data-table is-compact near-line"><caption class="sr-only">Hospitals near the DSH threshold</caption><tbody>${near.map((r) =>
    `<tr><th scope="row">${a(hospitalHref(`facility:${str(r.ccn)}`, state), hospitalName(str(r.ccn), display(str(r.name))).name)}${hospitalClosedLabel(str(r.ccn)) ? `<small>${html(hospitalClosedLabel(str(r.ccn))!)}</small>` : ""}</th><td class="num">${num(r.dsh_pct)!.toFixed(2)}%</td><td>${html(str(r.status) === "none" ? lower1(noRegistration.get(str(r.ccn)) || state.notInExport || "Not in the current export") : registrationLabels[(["participating", "future", "ended"].includes(str(r.status)) ? str(r.status) : "ended") as Registration].toLowerCase())}${r.rrc_or_sch ? " · RRC/SCH" : ""}</td></tr>`).join("")}</tbody></table></div>` : "";
  const all = laneOrder.flatMap((lane) => rows(lane).map((r) => ({ r, lane }))).sort((p, q) => num(p.r.dsh_pct)! - num(q.r.dsh_pct)!);
  const patientCell = (r: Row) => {
    const cap = obj(r.cap);
    if (Object.keys(cap).length) return num(cap.patient_pct) !== undefined ? `${num(cap.patient_pct)!.toFixed(2)} · year ended ${html(when(str(cap.patient_pct_year_end)))}` : "Not reported";
    return num(r.patient_pct) !== undefined ? `${num(r.patient_pct)!.toFixed(2)} · year ended ${html(when(str(r.period_end)))}` : "Not reported";
  };
  const dshCell = (r: Row) => `${num(r.dsh_pct)!.toFixed(2)}${Object.keys(obj(r.cap)).length ? " · at the 12% cap" : ""}`;
  const data = openTable("Hospitals against the DSH threshold", ["Hospital", "County", "DSH adjustment %", "Low-income patient %", "340B registration", "Cost report ending"], all.map(({ r, lane }) => [
    a(hospitalHref(str(r.id), state), display(str(r.name))), html(str(r.county) || countyNames[str(r.county_fips)] || ""), html(dshCell(r)), patientCell(r),
    html(statusText(r, lane) + (r.rrc_or_sch ? " · RRC/SCH" : "") + (Object.keys(obj(r.register_conflict)).length ? " · the register and the cost report disagree" : "")), html(when(str(r.period_end)))]), [2, 3]);
  const conflicts = all.filter(({ r }) => Object.keys(obj(r.register_conflict)).length).map(({ r }) => conflictText(display(str(r.name)), obj(r.register_conflict))).join("");
  return section("DSH adjustment and the 340B threshold", scope, `<div class="side-pair">${chart}${nearTable}</div>${data}${conflicts}`, "dsh");
}

type AuditSupplement = { id: string; locator: string | null; determination: string | null };

function auditOutcome(event: Row): AuditOutcome {
  const findings = strings(event.findings);
  if (!findings.length) return "";
  return findings.every(finding => finding === "No adverse findings") ? "no-findings" : "findings";
}

function auditFilters(state: State, years: [string, number][]) {
  const keep = new URL(pageUrl(state), "https://thevalleydesk.org").searchParams;
  keep.delete("audit_year");
  keep.delete("audit_outcome");
  keep.delete("audit_rows");
  const option = (value: string, label: string, selected: string) => `<option value="${html(value)}"${value === selected ? " selected" : ""}>${html(label)}</option>`;
  return `<form class="p340b-audit-filters" action="${base}#audits" method="get" aria-label="Filter published audits">
    ${[...keep].map(([key, value]) => `<input type="hidden" name="${html(key)}" value="${html(value)}">`).join("")}
    <label><span>Fiscal year</span><select name="audit_year">${option("", "All years", state.auditYear ?? "")}${[...years].reverse().map(([year]) => option(year, `FY ${year}`, state.auditYear ?? "")).join("")}</select></label>
    <label><span>Outcome</span><select name="audit_outcome">${option("", "All outcomes", state.auditOutcome ?? "")}${option("findings", "Findings reported", state.auditOutcome ?? "")}${option("no-findings", "No adverse findings", state.auditOutcome ?? "")}</select></label>
    <button class="button primary" type="submit">Filter audits</button></form>`;
}

async function auditSupplements(db: CommonsDb, events: Row[]) {
  const ids = events.map(event => str(event.record_id)).filter(Boolean);
  if (!ids.length) return new Map<string, AuditSupplement>();
  const query = `SELECT r.id, r.source_locator AS locator, json_extract(r.fields, '$.duplicate_discount_determination') AS determination
    FROM commons_records r JOIN commons_sources s USING (track,source_id)
    WHERE s.active=1 AND r.track='drug-pricing-340b-integrity' AND r.record_type='340b-covered-entity-audit'
    AND r.id IN (${ids.map(() => "?").join(",")})`;
  const rows = (await db.prepare(query).bind(...ids).all<AuditSupplement>()).results;
  return new Map(rows.map(row => [row.id, row]));
}

function auditItem(event: Row, state: State, supplement: AuditSupplement | undefined) {
  const name = display(str(event.entity)) || "Covered entity";
  const subject = str(event.subject_id);
  const ids = strings(event.audited_340b_ids);
  const counties = strings(event.counties).concat(str(event.county_fips)).map(id => countyNames[id]).filter(Boolean);
  const where = [...new Set(counties)].join(", ");
  const findings = strings(event.findings);
  const sanctions = strings(event.sanctions);
  const year = num(event.fiscal_year);
  const action = str(event.corrective_action_status);
  const closed = timestamp(str(event.closed_on));
  const outcome = auditOutcome(event);
  const headline = outcome === "no-findings" ? "No adverse findings" : outcome === "findings" ? "Findings reported" : "Outcome not summarized";
  const record = str(event.record_id) ? recordHref(str(event.record_id)) : undefined;
  const profile = hospitalHref(subject, state);
  const published = strings(event.findings_as_published);
  const publishedId = str(event.published_id_340b);
  const matched = strings(event.matched_registrations);
  const earlier = state.earlier?.get(subject.replace(/^facility:/, ""));
  const matchNote = str(event.match_note);
  const listText = (items: string[], fallback: string) => items.length ? `<ul>${items.map(text => `<li>${html(text)}</li>`).join("")}</ul>` : `<p>${html(fallback)}</p>`;
  const source = externalLink(str(event.source_url), `HRSA ${year ? `FY ${year} ` : ""}audit results`);
  const historyIds = [subject, ...strings(event.entity_ids)].filter(id => /^(?:facility|hrsa-340b):/.test(id));
  const history = [...new Set(historyIds)].filter(id => id !== state.subject).map(id =>
    a(pageUrl(state, { subject: id, auditYear: undefined, auditOutcome: undefined, auditAll: true }) + "#audits",
      historyIds.every(value => value === id) ? "Audit history for this entity" : `Audit history for ${id.split(":")[1]}`)).join("");
  return `<li class="p340b-audit-item"><div class="p340b-audit-heading"><h3>${a(profile, name)}</h3>${where ? `<p>${html(where)}</p>` : ""}</div>
    <div class="p340b-audit-tags"><span>${year ? `FY ${year}` : "Fiscal year not stated"}</span><strong>${headline}</strong>${closed ? `<span>Closed ${closed}</span>` : action ? `<span>Corrective action reported as ${html(action.toLowerCase())}</span>` : ""}</div>
    <details class="p340b-audit-detail"><summary>View findings and corrective action<span class="sr-only"> for ${html(name)}${year ? `, FY ${year}` : ""}</span></summary>
      <dl class="p340b-audit-facts"><div><dt>Published findings</dt><dd>${listText(findings, "No findings summary is available.")}</dd></div>
      ${published.length ? `<div><dt>Labels as published</dt><dd>${html(published.join("; "))}</dd></div>` : ""}
      <div><dt>Published sanctions</dt><dd>${listText(sanctions, "No sanction is listed in this summary.")}</dd></div>
      <div><dt>Corrective action in the source</dt><dd>${html(action || "Not stated")}</dd></div>
      <div><dt>Audit closure date</dt><dd>${closed || "Not stated"}</dd></div>
      <div><dt>340B ID as published</dt><dd>${html(publishedId || (ids.length ? ids.join(", ") : "Not given"))}</dd></div>
      <div><dt>Matched registration</dt><dd>${matched.length ? html(matched.join(", ")) : earlier ? html(str(earlier.status_label)) : `None in the current export`}${matchNote ? `<br>${html(matchNote)}` : ""}</dd></div></dl>
      ${supplement?.determination ? `<p class="p340b-audit-note">${html(supplement.determination)}.</p>` : ""}
      <div class="p340b-audit-links">${source}${record ? a(record, "Commons audit record") : ""}${history}</div>
      ${supplement?.locator ? `<p class="p340b-audit-note">${html(supplement.locator)}</p>` : ""}
    </details></li>`;
}

async function auditSection(db: CommonsDb, overview: Row, events: { status: number; body: Row } | undefined, state: State, entity?: Row) {
  const audits = obj(overview.audits);
  const subject = str(entity?.id) || state.subject;
  const scoped = subject || state.county || state.entity !== "all" || state.auditYear || state.auditOutcome;
  const all = events?.status === 200 ? list(events.body.events) : null;
  const fy = series(audits.by_fy);
  if (!all) return section("HRSA audits", "", `<p class="p340b-empty">Audit records are temporarily unavailable.</p>`, "audits");
  const filtered = all.filter(event => {
    const id = str(event.subject_id);
    const linked = strings(event.entity_ids);
    const hospital = [id, ...linked].some(value => Boolean(ccnOf(value)));
    return (!state.county || state.county === event.county_fips || strings(event.counties).includes(state.county)) &&
      (!subject || id === subject || linked.includes(subject)) &&
      (state.entity === "all" || (state.entity === "hospital") === hospital) &&
      (!state.auditYear || String(event.fiscal_year) === state.auditYear) &&
      (!state.auditOutcome || auditOutcome(event) === state.auditOutcome);
  });
  const total = scoped ? filtered.length : num(audits.count) ?? filtered.length;
  const shown = state.auditAll ? filtered : filtered.slice(0, auditSummarySize);
  // The source notes can be unavailable while the reviewed audit summaries are still readable.
  const supplements = await auditSupplements(db, shown).catch(() => new Map<string, AuditSupplement>());
  const where = state.county ? `${countyFull(state.county)}` : "the nine counties";
  const name = subject && (display(str(entity?.name)) || display(str(filtered[0]?.entity)) || subject);
  const scope = `${name ? html(name) : `Audits linked to ${html(where)}`}`;
  const countLine = scoped || total > shown.length ? `<p class="p340b-audit-note">${shown.length < total ? `Showing ${count(shown.length)} of ` : ""}${count(total)} ${total === 1 ? "audit" : "audits"}${fy.length && !scoped ? ` across FY ${fy[0]![0]}–${fy.at(-1)![0]}` : ""}</p>` : "";
  const more = total > shown.length && !state.auditAll ? a(pageUrl(state, { auditAll: true }) + "#audits", `Show all ${count(total)} audits`) : "";
  const clear = subject ? a(pageUrl(state, { subject: undefined, auditAll: undefined }) + "#audits", state.county ? "Return to county audits" : "Return to regional audits") : "";
  const sourceGuide = externalLink(auditGuide, "How HRSA audits and closes cases");
  const guide = `<details class="p340b-audit-guide"><summary>What the findings mean</summary><dl class="p340b-audit-facts">
    <div><dt>Diversion</dt><dd>A 340B drug was transferred to a person who was ineligible to receive it through that entity.</dd></div>
    <div><dt>Duplicate discount (Medicaid) finding</dt><dd>A manufacturer provides both a 340B discount and a Medicaid drug rebate for the same drug. Includes findings about the site’s Medicaid Exclusion File listing, a fee-for-service billing listing.</dd></div>
    <div><dt>Registry entry wrong or missing</dt><dd>The entity’s entry in HRSA’s 340B registry (OPAIS), including its outpatient sites and contract pharmacies, was wrong or incomplete.</dd></div>
    </dl>${openTable("Each published finding label and its group", ["Label as published", "Group"], Object.entries(obj(audits.label_to_group)).map(([label, group]) => [html(label), html(str(group))]))}<p class="p340b-audit-note">HRSA closes an audit after the entity confirms any required corrective action was implemented and applicable repayments were resolved.</p>
    <div class="p340b-audit-links">${externalLink("https://www.hrsa.gov/opa/program-requirements", "HRSA program requirements")}${externalLink("https://www.hrsa.gov/opa/program-requirements/medicaid-exclusion", "HRSA Medicaid Exclusion File guidance")}</div></details>`;
  const body = shown.length ? `<ol class="p340b-audit-list">${shown.map(event => auditItem(event, state, supplements.get(str(event.record_id)))).join("")}</ol>`
    : `<p class="p340b-empty">No published HRSA audit in the Commons matches this selection.</p>`;
  const yearly = fy.map(([, v]) => v);
  const perYear = yearly.length ? (Math.min(...yearly) === Math.max(...yearly) ? String(yearly[0]) : `${Math.min(...yearly)} to ${Math.max(...yearly)}`) : "";
  const findings = scoped ? [] : pairs(audits.findings).filter(([label]) => label !== "No adverse findings");
  const side = findings.length ? `<div class="side-col"><p class="side-label">Audits by finding group</p>${meters(findings.slice(0, 8), "Number of audits in each finding group")}<p class="p340b-line">One audit can be in several groups.${perYear ? ` ${perYear} audits a year: no yearly trend is drawn.` : ""}</p></div>` : "";
  return section("HRSA audits", scope, `<p class="p340b-audit-intro">These are public audit results linked to regional entities. The published outcome covers the scope and period of that audit. The fiscal year identifies the audit, and the closure date can be later. Check HRSA for case updates and use current registration records for participation.</p>
    ${guide}${auditFilters(state, fy)}${countLine}<div class="p340b-audit-links">${more}${clear}${sourceGuide}${a(`${api}/340b/events?kind=audit&format=csv`, "Regional audit CSV")}</div><div class="side-pair"><div>${body}</div>${side}</div>`, "audits");
}

const disclosureKind = (kind: string) => { const t = kind.replaceAll("_", " ").replace(/340b/gi, "340B"); return t.charAt(0).toUpperCase() + t.slice(1); };

/** A filing can name several hospitals. Its amount belongs to its stated reporting scope. */
function disclosureSection(events: { status: number; body: Row }, state: State, subject: string | undefined, query: string) {
  const { county } = state;
  const heading = "Hospital disclosures";
  const track = `${base}?view=records&track=drug-pricing-340b-disclosures&hospital_links=1${county ? `&county_fips=${county}` : ""}`;
  const selected = subject ? track + "&subject_id=" + encodeURIComponent(subject) : track;
  const where = county ? countyFull(county) : "the nine counties";
  const records = a(track, `All disclosures for ${where}`);
  if (events.status !== 200) return section(heading, records, '<p class="p340b-empty">The disclosure list is temporarily unavailable.</p>', "disclosures");
  const all = list(events.body.events);
  const kinds = new Map<string, Row[]>();
  for (const e of all) {
    const kind = num(e.amount_usd) === undefined ? "No amount stated" : str(e.amount_kind) || disclosureKind(str(e.disclosure_kind));
    kinds.set(kind, [...(kinds.get(kind) ?? []), e]);
  }
  const item = (e: Row) => {
    const ids = strings(e.entity_ids);
    const hospitals = strings(e.covers_hospitals).map(display);
    const counties = strings(e.counties);
    const name = display(str(e.entity));
    const amount = num(e.amount_usd);
    const date = str(e.date) || str(e.period_end) || str(e.period_start);
    const basis = str(e.date_basis) || (e.period_end === date ? "period end" : e.period_start === date ? "period start" : "");
    const meaning = basis === "document date" && date.length === 4 ? "document year" : basis;
    const record = str(e.record_id) ? `${selected}&id=${encodeURIComponent(str(e.record_id))}` : undefined;
    const linked = hospitals.filter(h => h !== name);
    const meta = [str(e.scope).replaceAll("_", " "), amount === undefined ? disclosureKind(str(e.disclosure_kind)) : "",
      linked.length ? "Linked hospitals · " + linked.join(", ") : "",
      counties.length > 1 ? "Linked counties · " + counties.map(c => countyNames[c] || c).join(", ") : ""].filter(Boolean).join(" · ");
    const profile = ids.length === 1 ? hospitalHref(ids[0]!, state) : undefined;
    const figure = amount === undefined ? html(str(e.title) || "No amount stated") : `<b>${wholeMoney(amount)}</b>`;
    return `<li><div><span class="rr-title">${html(name)}</span><span class="rr-meta">${html(meta)}</span>${profile ? a(profile, "Hospital profile") : ""}</div><p class="rr-highlight">${figure}</p><p class="rr-period"><strong>${record ? a(record, when(date) || "Undated") : html(when(date) || "Undated")}</strong>${date && meaning ? `<span>${html(meaning)}</span>` : ""}</p></li>`;
  };
  // Within each amount kind sort by dollars. Narrative statements retain the event ledger's date order.
  const groups = [...kinds].sort(([p], [q]) => p.localeCompare(q)).map(([kind, rows]) =>
    `<h3 class="p340b-kind">${html(kind)} · ${count(rows.length)}</h3><ol class="rr-list is-ruled">${rows.sort((p, q) => (num(q.amount_usd) ?? 0) - (num(p.amount_usd) ?? 0)).map(item).join("")}</ol>`).join("");
  const scope = [records, subject ? a(selected, "Selected records") : "", a(`${api}/340b/events?kind=disclosure&format=csv${query}`, "CSV")].filter(Boolean).join(" · ");
  const intro = `<p class="p340b-line">IRS returns and issuer statements linked to ${html(where)}${subject ? " and the selected entity" : ""}. Each filing appears once. Amounts apply to the scope shown. A hospital link does not assign a share to that hospital or county.</p>`;
  return section(heading, scope, groups ? intro + groups : '<p class="p340b-empty">No hospital disclosures in the Commons match this selection.</p>', "disclosures");
}
/** Each comparison of a Medicare remedy payment with a hospital's own statement, with what each side includes (D274). */
function comparisons(overview: Row) {
  const rows = list(overview.remedy_comparisons);
  if (!rows.length) return "";
  const body = rows.map((r) => {
    const comparable = r.comparable !== false;
    const period = strings(r.statement_period).map(when).join(" to ");
    const hospitals = list(r.hospitals_summed);
    const summed = hospitals.length ? `<ul>${hospitals.map((h) => `<li>${html(display(str(h.name)))} ${money(num(h.usd) ?? 0)}</li>`).join("")}</ul>` : "";
    const statement = comparable
      ? `${money(num(r.statement_usd) ?? 0)} · Medicare remedy payment record in the hospital’s statement${period ? `, ${html(period)}` : ""}`
      : `${money(num(r.statement_usd) ?? 0)} · savings the hospital estimates for one year`;
    const list_ = comparable
      ? `${money(num(r.list_usd) ?? 0)}${hospitals.length ? ` · ${count(hospitals.length)} hospitals` : " · CMS list"}${summed}`
      : `${money(num(r.list_usd) ?? 0)} · Medicare remedy payment, one payment for 2018 to 2022`;
    const difference = comparable ? (num(r.difference_usd) !== undefined ? money(Math.abs(num(r.difference_usd)!)) : "—") : "Not compared";
    return [html(display(str(r.name))), statement, list_, html(difference), html([str(r.includes), str(r.what_it_shows)].filter(Boolean).join(" "))];
  });
  return `<p class="side-label">Remedy payments against hospital statements</p>${openTable("Medicare remedy payments against hospital statements",
    ["Hospital or system", "Hospital statement", "CMS payment list", "Difference", "What each includes"], body)}`;
}

/** Distinguish unread text, an unsuccessful search and legacy records without extraction evidence (D192). */
function noticeSection(overview: Row) {
  const rows = list(overview.manufacturer_notices);
  if (!rows.length) return "";
  const body = rows.map((n) => {
    const dates = strings(n.dates_stated);
    const result = n.text_read === false ? "Notice text unread" : dates.length ? dates.map(when).join("; ")
      : n.text_read === true ? "No effective date found in the text read" : "Date unknown";
    return [a(str(n.source_url), str(n.manufacturer)), html(when(str(n.directory_date))), html(result)];
  });
  return section("Manufacturer notices", `${count(rows.length)} notices · 340B ESP directory`,
    `${openTable("Manufacturer contract pharmacy notices", ["Manufacturer", "Directory date", "Dates stated in the notice"], body)}<p class="p340b-line">The search looks for dates near words such as “effective” and “beginning”. It can miss dates or find several. The directory date is shown separately.</p>`, "notices");
}

/** The active contracts the register lists at stores that have closed (D216). */
function closedSection(overview: Row, state: State) {
  const rows = list(overview.closed_stores).filter((r) => !state.county || r.county_fips === state.county);
  if (!rows.length) return "";
  const body = rows.map((r) => {
    const reports = list(r.reports).map((x) => `${str(x.publisher)} ${when(str(x.published))}`).join("; ");
    return [html(display(str(r.pharmacy))) + (str(r.store) ? ` · ${html(str(r.store))}` : ""), html(`${display(str(r.street))}, ${display(str(r.city))}, ${str(r.state)}`),
      html(str(r.id_340b)), html(str(r.register_status).replace(/^./, (c) => c.toUpperCase())), html(`Store closed · ${reports}`)];
  });
  return section("Listed as active, store closed", `${count(rows.length)} contracts · active means active in the register`,
    `${openTable("Active register contracts at closed stores", ["Filed pharmacy name", "Address", "Covered entity", "Register", "Store"], body)}${volumeLine()}`, "closed-stores");
}

/** Hospitals that took part earlier but are not in the current export, with the evidence (D076). */
function earlierSection(overview: Row) {
  const rows = list(overview.earlier_participants);
  if (!rows.length) return "";
  const evidenceText = (e: Row) => num(e.amount_usd) !== undefined
    ? `${str(e.kind)}, ${money(num(e.amount_usd)!)}, ${str(e.years).replace("-", " to ")}`
    : `${str(e.kind)}, FY ${num(e.audit_fiscal_year) ?? ""}, 340B ID ${str(e.id_340b)}; dates of participation not read`;
  const body = rows.map((r) => [html(display(str(r.name))), html(str(r.status_label)), html(list(r.evidence).map(evidenceText).join("; ")), html(countyNames[str(r.county_fips)] ?? "")]);
  return section("Took part earlier, not in the current export", `${count(rows.length)} hospitals`,
    openTable("Hospitals that took part earlier", ["Hospital", "Status", "Evidence", "County"], body), "earlier");
}

// ---- B4: drug prices and the 340B line (code-meanings rows, generation with page rows)

type Drug = { code: string; brand: string; rank: number };
type DrugData = { list: Drug[]; overview: Row; shown?: { status: number; body: Row }; codes: string[] };

const drugCaution = "Hospital files show posted negotiated rates. They cannot tell us what anyone paid or reveal 340B ceiling prices.";
/** program_340b values other than participating, in ledger order. Unmapped is never "no registration". */
const statusWords: [string, string][] = [
  ["ended", "to ended registrations"], ["future", "to registrations not yet started"], ["none", "to none"],
  ["outside_region", "to hospitals outside the region"], ["unmapped", "not mapped to a hospital"],
];
const drugHref = (code: string) => `${base}?view=drug-prices&drug=${encodeURIComponent(code)}`;
const ratio = (v: number) => `${v.toFixed(2)}×`;
const middle = (values: number[]) => {
  const sorted = [...values].sort((p, q) => p - q), half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
};

/** The drugs with negotiated rates, in Part B rank order, from the overview row (stored as columns and rows). */
function drugsWithRates(overview: Row): Drug[] {
  const table = obj(overview.drugs);
  const columns = Array.isArray(table.columns) ? table.columns.map(String) : [];
  const rows = Array.isArray(table.rows) ? table.rows.filter((r): r is unknown[] => Array.isArray(r)) : [];
  const at = (name: string) => columns.indexOf(name);
  const [code, brand, generic, rank, negotiated] = ["code", "brand", "generic", "rank", "neg_median"].map(at) as [number, number, number, number, number];
  if (code < 0 || rank < 0 || negotiated < 0) return [];
  return rows.map((r) => ({ code: str(r[code]), brand: str(r[brand]) || str(r[generic]) || str(r[code]), rank: num(r[rank]) ?? Infinity, has: r[negotiated] !== null && r[negotiated] !== undefined }))
    .filter((d) => d.has && drugPattern.test(d.code)).sort((p, q) => p.rank - q.rank).map(({ code, brand, rank }) => ({ code, brand, rank }));
}

/** The rows B4 reads: the drug-overview row (2 rows with the release), then one keyed read of at most 8 drugs (n). */
async function loadDrugs(db: CommonsDb, state: State, origin: string): Promise<DrugData | undefined> {
  if (state.entity === "other") return undefined; // hospital price files only
  // The context route answers 404 from the release row alone when the generation has no page rows.
  const read = codeReader(db, origin);
  const overview = await read("/code-context?section=drug-overview");
  if (overview.status !== 200) return undefined;
  const list = drugsWithRates(overview.body);
  if (!list.length) return undefined;
  const codes = state.drug ? list.filter((d) => d.code === state.drug).map((d) => d.code) : list.slice(0, drugsShown).map((d) => d.code);
  const shown = codes.length ? await read(`/drug-prices?drugs=${codes.join(",")}`) : undefined;
  return { list, overview: overview.body, shown, codes };
}

// Each file has its own comparison quarter. A later limit cannot establish the basis of an earlier one.
function fileBasis(limits: Row[], quarter: unknown) {
  if (!/^\d{4}-(01|04|07|10)$/.test(str(quarter))) return "Unknown";
  const matches = limits.filter(q => q.quarter === quarter);
  const limit = matches[0];
  const price = Number(str(limit?.payment_limit));
  if (!limit || matches.length !== 1 || !Number.isFinite(price) || price <= 0) return "Unknown";
  return limit.limit_basis === "asp" ? "ASP" : limit.limit_basis === "awp" ? "AWP" : "Unknown";
}

/** Pooled negotiated lines exclude self-pay, Medigap, military, VA and other federal program rates. */
const negotiatedMedian = (file: Row) => {
  const v = Number(str(obj(obj(file.kinds).negotiated).median_of_line_medians) || NaN);
  return Number.isFinite(v) && v > 0 ? v : undefined;
};

function drugSection(data: DrugData, state: State) {
  const inCounty = (f: Row) => !state.county || f.county_fips === state.county;
  const brandOf = new Map(data.list.map((d) => [d.code, d.brand]));
  const drugs = data.shown?.status === 200 ? list(data.shown.body.drugs) : [];
  const rows = drugs.map((d) => {
    const code = str(d.code), limits = list(d.limits_by_quarter);
    const files = list(d.files).filter(inCounty).flatMap(f => {
      const v = negotiatedMedian(f);
      return v === undefined ? [] : [{ v, participating: f.program_340b === "participating", basis: fileBasis(limits, f.limit_quarter) }];
    });
    const bases = new Set(files.map(f => f.basis));
    const basis = bases.has("Unknown") ? "Unknown" : bases.size === 1 ? files[0]!.basis : "Mixed";
    const on = files.filter((f) => f.participating).map((f) => f.v), off = files.filter((f) => !f.participating).map((f) => f.v);
    return { name: brandOf.get(code) ?? (str(d.brand) || code), code, basis, href: drugHref(code), a: on, c: off,
      aMedian: on.length ? middle(on) : null, cMedian: off.length ? middle(off) : null };
  }).filter((r) => r.a.length + r.c.length > 0);
  const where = state.county ? `${countyFull(state.county)}` : "";
  const query = data.codes.join(",");
  const scope = [`Negotiated ÷ Part B limit · median per file${where ? ` · ${html(where)}` : ""}`,
    ...(query ? [a(`${api}/drug-prices?drugs=${query}&format=csv`, "CSV"), a(`${api}/drug-prices?drugs=${query}`, "JSON")] : [])].join(" · ");
  // The ledger line: the price files with drug ratios, by the 340B status of the hospital their CCN maps to.
  const files = list(data.overview.files).filter(inCounty);
  const byStatus = new Map<string, number>();
  for (const f of files) byStatus.set(str(f.program_340b), (byStatus.get(str(f.program_340b)) ?? 0) + 1);
  const rest = statusWords.filter(([k]) => byStatus.get(k)).map(([k, words]) => `${count(byStatus.get(k)!)} ${words}`);
  const line = files.length ? `<p class="p340b-line"><strong>${count(byStatus.get("participating") ?? 0)}</strong> of ${count(files.length)} price files with drug ratios${where ? ` in ${html(where)}` : ""} map to participating 340B hospitals${rest.length ? ` · ${rest.join(" · ")}` : ""}</p>` : "";
  const caution = `<details class="methods"><summary>Drug price methods</summary><p class="caution-line">${html(drugCaution)}</p></details>`;
  if (!rows.length) {
    const message = state.drug && !data.codes.length ? "No price file reports negotiated rates for this drug."
      : `No price file${where ? ` in ${html(where)}` : ""} reports negotiated rates for ${state.drug ? "this drug" : "these drugs"}.`;
    return section("Drug prices and the 340B line", scope, `<p class="p340b-empty">${message} ${state.drug ? a(pageUrl(state, { drug: undefined }), "Show the top drugs") : ""}</p>${line}${caution}`, "drug-prices");
  }
  const [low, high] = [0.5, 2];
  const all = rows.flatMap((r) => [...r.a, ...r.c]);
  const asp = rows.filter(r => r.basis === "ASP");
  const eligible = asp.reduce((n, r) => n + r.a.length + r.c.length, 0);
  const below = asp.map(r => ({ name: r.name, n: [...r.a, ...r.c].filter(v => v < 0.7311).length })).filter(r => r.n > 0);
  const outside = all.some(v => v < low || v > high);
  const caption = [
    "Each tick shows one file’s median negotiated rate for one drug divided by its Part B limit.",
    eligible && `Ticks below ASP −22.5%: ${count(below.reduce((s, r) => s + r.n, 0))} of ${count(eligible)}${below.length ? ` (${below.map(r => html(r.name)).join(", ")})` : ""}.`,
    rows.some(r => r.basis === "AWP") && "AWP means average wholesale price.",
    asp.length !== rows.length && "Only drugs with average sales price limits for every file shown qualify for the historical comparison.",
    outside && `Files beyond ${low}–${high}× sit at the edge.`,
  ].filter(Boolean).join(" ");
  const chart = ratioStrips(rows, { name: "Median negotiated rate per hospital price file ÷ Medicare limit: files of participating 340B hospitals against other files", domain: [low, high], aName: "340B", cName: "Other", caption });
  const dataTable = table("Same data as a table", ["Drug", "Code", "340B files", "Median", "Other files", "Median", ...(eligible ? ["Below 0.7311×"] : []), `Above ${high}×`], rows.map((r) => {
    const values = [...r.a, ...r.c];
    const code = r.basis === "ASP" ? r.code : `${r.code} (${r.basis} basis)`;
    const under = r.basis === "ASP" ? count(values.filter(v => v < 0.7311).length) : "—";
    return [a(r.href, r.name), html(code), count(r.a.length), r.aMedian === null ? "—" : ratio(r.aMedian), count(r.c.length), r.cMedian === null ? "—" : ratio(r.cMedian), ...(eligible ? [under] : []), count(values.filter(v => v > high).length)];
  }), [2, 3, 4, 5, 6, 7]);
  return section("Drug prices and the 340B line", scope, `${chart}${dataTable}${line}${caution}`, "drug-prices");
}

function sources(overview: Row) {
  const rows = list(overview.sources);
  if (!rows.length) return "";
  // Earlier releases counted some outside-hospital records twice across the two geographic views.
  const showCount = (s: Row) => num(s.records) !== undefined
    && (s.source_id !== "hrsa-340b-outside-hospitals" || num(obj(obj(overview.region).contract_network).total) !== undefined);
  return `<details class="figure-source"><summary>Sources · ${rows.length}</summary><dl>${rows.map((s) =>
    `<dt>${html(str(s.publisher))}</dt><dd>${externalLink(str(s.url), str(s.title)) || html(str(s.title))}${showCount(s) ? ` · ${count(num(s.records)!)} records` : ""}</dd>`).join("")}</dl></details>`;
}

function filterRow(overview: Row, state: State, subjectName?: string, drugs?: Drug[]) {
  const option = (value: string, label: string, current?: string) => `<option value="${html(value)}"${value === (current ?? "") ? " selected" : ""}>${html(label)}</option>`;
  const hospitals = list(overview.hospitals).filter((h) => (!state.county || h.county_fips === state.county)
    && (state.registration === "all" || h.status === state.registration));
  const choices = hospitals.map((h) => [str(h.id), display(str(h.name)) + (h.registered_outside === true ? " (registered outside)" : "")] as const).sort(([, p], [, q]) => p.localeCompare(q));
  if (state.subject && !choices.some(([id]) => id === state.subject)) choices.unshift([state.subject, subjectName ?? state.subject] as const);
  const summary = [state.county && countyNames[state.county], state.entity !== "all" && entityLabels[state.entity],
    state.registration !== "all" && registrationLabels[state.registration], subjectName, state.drug].filter(Boolean).join(" · ");
  return `<details class="filter-row pricing-filters" id="research-filters"><summary>Filters${summary ? " · " + html(summary) : ""}</summary>
    <form class="rr-form is-row" action="${base}" method="get"><input type="hidden" name="view" value="340b">
    <label><span>County</span><select name="county">${option("", "All nine counties", state.county)}${Object.entries(countyNames).map(([f, n]) => option(f, n, state.county)).join("")}</select></label>
    <label><span>Covered entity</span><select name="entity">${(Object.keys(entityLabels) as Entity[]).map((k) => option(k === "all" ? "" : k, entityLabels[k], state.entity === "all" ? "" : state.entity)).join("")}</select></label>
    <label><span>Registration</span><select name="registration">${(Object.keys(registrationLabels) as Registration[]).map((k) => option(k === "all" ? "" : k, registrationLabels[k], state.registration === "all" ? "" : state.registration)).join("")}</select></label>
    <label><span>Hospital</span><select name="subject">${option("", "Nine-county series", state.subject)}${choices.map(([id, name]) => option(id, name, state.subject)).join("")}</select></label>
    ${drugs?.length ? `<label><span>Drug</span><select name="drug">${option("", `Top ${drugsShown} drugs`, state.drug)}${drugs.map((d) => option(d.code, `${d.brand} · ${d.code}`, state.drug)).join("")}</select></label>` : ""}
    <button class="button primary" type="submit">Apply</button></form></details>`;
}

const notLoaded = (status: number) => ({
  status, title,
  content: `<div class="rr-view p340b-view"><h1 class="sr-only">${title}</h1><p class="p340b-empty">${icon("hospital-340b")} 340B data is not loaded right now. Try again shortly, or browse the ${a(`${base}?view=records&track=drug-pricing-340b`, "340B source records")}.</p></div>`,
});

/** /discover/data?view=340b[&county=][&entity=][&registration=][&subject=] */
export async function program340bView(db: CommonsDb, params: URLSearchParams, origin: string): Promise<Result> {
  let state: State;
  try {
    state = readState(params);
  } catch (error) {
    if (!(error instanceof QueryError)) throw error;
    return { status: 400, title, content: `<div class="rr-view p340b-view"><h1 class="sr-only">${title}</h1><p class="p340b-empty">${html(error.message)} ${a(`${base}?view=340b`, "Clear filters")}</p></div>` };
  }
  const read = unifiedReader(db, origin);
  const overview = await read("/340b");
  // The release row is missing, or the 340B row is (mid-switch): a short message, never a partial page.
  if (overview.status !== 200) return notLoaded(503);
  const subjectPath = state.subject ? `/340b/entities/${encodeURIComponent(state.subject).replaceAll("%3A", ":")}` : "";
  const auditSize = state.auditAll || state.county || state.subject || state.auditYear || state.auditOutcome || state.entity !== "all" ? 100 : auditSummarySize;
  state.noProfile = new Set(list(overview.body.hospitals).filter((h) => h.registered_outside === true).map((h) => str(h.id)));
  state.earlier = new Map(list(overview.body.earlier_participants).map((p) => [str(p.ccn), p]));
  state.notInExport = str(overview.body.not_in_export);
  // Resolve a bare CCN or registration alias just as the network and audit panels do.
  const selected = subjectPath ? read(subjectPath) : undefined;
  const loadDisclosures = async () => {
    const entity = await selected;
    const subject = str(entity?.body.id) || state.subject;
    const query = (state.county ? `&county=${state.county}` : "") + (subject ? "&subject_id=" + encodeURIComponent(subject) : "");
    return { subject, query, events: await read(`/340b/events?kind=disclosure&size=50${query}`) };
  };
  const [dsh, audits, disclosures, entity, drugs, contracts] = await Promise.all([
    state.entity === "other" ? undefined : read("/340b/dsh"),
    read(`/340b/events?kind=audit&size=${auditSize}`),
    loadDisclosures(),
    selected,
    loadDrugs(db, state, origin),
    // One indexed key range for the chosen entity: its first 50 contracts, active first.
    subjectPath ? read(`${subjectPath}/contract-pharmacies?size=50`) : undefined,
  ]);
  const body = overview.body;
  // Keep source notes once per page. The drug panel has its own explanation of ceiling prices.
  const cautions = [...new Set([...(Array.isArray(body.caution) ? body.caution : []), ...(dsh?.status === 200 && Array.isArray(dsh.body.caution) ? dsh.body.caution : [])]
    .filter((c): c is string => typeof c === "string"))];
  const subjectName = entity?.status === 200 ? display(str(entity.body.name)) : undefined;
  const where = state.county ? `${countyFull(state.county)}` : "the nine counties";
  // B4 states the ceiling-price caution beside the drug prices, so the data's own line moves there with it.
  const drugPart = drugs ? drugSection(drugs, state) : "";
  const { figures, breakdown } = band(body, state);
  const notes = cautions.filter(c => !(drugPart && /ceiling prices/i.test(c)))
    .map(c => `<p class="caution-line">${html(c)}</p>`).join("");
  const auditPart = await auditSection(db, body, audits, state, entity?.status === 200 ? entity.body : undefined);
  const parts = [
    ["counties", "Counties", countySection(body, state)],
    ["remedy", "2018 to 2022 payment", remedySection(body, state)],
    ["by-year", "Annual trends", yearSection(body)],
    ["network", "Pharmacy contracts", networkSection(body, state, entity, contracts)],
    ["closed-stores", "Closed stores", closedSection(body, state)],
    ["dsh", "DSH threshold", dshSection(dsh, state)],
    ["earlier", "Took part earlier", state.entity === "other" ? "" : earlierSection(body)],
    ["drug-prices", "Drug prices", drugPart],
    ["audits", "HRSA audits", auditPart],
    ["disclosures", "Hospital disclosures", disclosureSection(disclosures.events, state, disclosures.subject, disclosures.query)],
    ["notices", "Manufacturer notices", noticeSection(body)],
  ].filter(([, , content]) => content);
  const jump = parts.map(([id, label]) => a("#" + id, label)).join("");
  return {
    status: 200,
    title: state.county ? `${title} · ${countyFull(state.county)}` : title,
    content: `<div class="rr-view p340b-view"><h1 class="sr-only">340B drug pricing program in ${html(where)}</h1>
      ${filterRow(body, state, subjectName, drugs?.list)}
      ${figures}
      <div class="program-links">
        <details class="price-notes"><summary>On this page</summary><nav aria-label="340B sections">${jump}</nav></details>
        ${`<details class="methods"><summary>Methods</summary>${breakdown}<p class="caution-line">Listed for Medicaid billing: a site missing from the federal Medicaid Exclusion File list may use another method, so being absent proves nothing.</p>${notes}</details>`}
      </div>
      ${parts.map(([, , content]) => content).join("")}${sources(body)}</div>`,
  };
}
