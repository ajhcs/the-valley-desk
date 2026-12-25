import { externalLink, html } from "../ingest/public-directory-ui";
import { cachedProjection } from "../ingest/public-projection-cache";
import type { CommonsDb } from "./commons";
import { countyFull, countyNames } from "./commons-query";
import { hospitalClosedLabel, hospitalName } from "./hospital-names";
import { footnoteText } from "./hospital-quality-words";

const base = "/discover/data";
const dataset = "cms-hospital-hai-2026-11";
const active = `FROM commons_records r JOIN commons_sources s USING (track,source_id)
  WHERE r.track='health-measures' AND r.source_id=? AND s.active=1 AND r.record_type='hospital_infection_measure'
    AND r.status<>'suppressed'`;
const scopeFields = `json_extract(r.fields,'$.measure_family_id') AS family,
  json_extract(r.fields,'$.measure_label') AS label,r.period_start AS start,r.period_end AS end`;
const hospitalFields = `r.id,r.county_fips AS county,json_extract(r.fields,'$.facility_id') AS ccn,
  json_extract(r.fields,'$.facility_name_as_reported') AS name,json_extract(r.fields,'$.national_comparison_as_reported') AS designation,
  json_extract(r.fields,'$.components') AS components,s.url,s.title,s.publisher,s.attribution`;
const familyLabels: Record<string, string> = {
  HAI_1: "Central line infections", HAI_2: "Urinary catheter infections", HAI_3: "Colon surgery",
  HAI_4: "Abdominal hysterectomy", HAI_5: "MRSA bacteremia", HAI_6: "C. difficile",
};
const comparisonLabels = [
  ["Better than the National Benchmark", "Better"],
  ["No Different than National Benchmark", "No different"],
  ["Worse than the National Benchmark", "Worse"],
  ["Not Available", "Unavailable"],
] as const;

type Scope = { family: string; label: string; start: string; end: string };
type Hospital = {
  id: string; county: string; ccn: string; name: string; designation: string | null;
  components: string; url: string; title: string; publisher: string; attribution: string | null;
};
type Component = { status: string; value: number | null; source_score: string; footnotes: string[] };
type Components = { sir: Component; confidence_lower: Component; confidence_upper: Component };
// name is the reviewed display name for the Medicare number; filed is the name CMS printed when it differs.
type HospitalData = Hospital & { data: Components; filed: string | null; closed: string | null };
type Projection = { nonce: string; scopes: Scope[]; groups: Map<string, HospitalData[]> };
// Keep completed public data here. No request shares D1 promises or bodies.
const projections = new WeakMap<object, Projection>();
const scopeKey = (s: Scope) => JSON.stringify([s.family, s.start, s.end]);
const unpack = (row: Hospital): HospitalData => {
  const shown = hospitalName(row.ccn, row.name);
  return { ...row, name: shown.name || row.name, filed: shown.filedAs, closed: hospitalClosedLabel(row.ccn), data: JSON.parse(row.components) as Components };
};
const byName = (a: HospitalData, b: HospitalData) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.ccn.localeCompare(b.ccn);

async function infectionProjection(db: CommonsDb, binding: object) {
  // A failed live guard cannot authorize a previous isolate or edge copy.
  let nonce: string | undefined;
  try {
    nonce = (await db.prepare("SELECT nonce FROM infection_view_revision WHERE id=1").all<{ nonce: string }>()).results[0]?.nonce;
  } catch (error) {
    if (error instanceof Error && /no such table: (?:main\.)?infection_view_revision\b/.test(error.message)) return undefined;
    throw error;
  }
  if (!nonce) return undefined;
  const held = projections.get(binding);
  if (held?.nonce === nonce) return held;
  const records = await cachedProjection(db.projections, "commons-infection-observations", dataset, async () => nonce, async () => {
    // The live guard and this fill can straddle a source mutation. Keep a
    // sentinel from the same statement so a raced fill cannot acquire the old key.
    const { results } = await db.prepare(`SELECT v.nonce, ${scopeFields}, ${hospitalFields}
      FROM infection_view_revision v
      LEFT JOIN commons_sources s ON v.nonce=? AND s.track='health-measures' AND s.source_id=? AND s.active=1
      LEFT JOIN commons_records r ON r.track=s.track AND r.source_id=s.source_id
        AND r.record_type='hospital_infection_measure' AND r.status<>'suppressed'
      WHERE v.id=1 ORDER BY end DESC,start DESC,family,name COLLATE NOCASE,ccn,r.id`)
      .bind(nonce,dataset).all<Scope & Hospital & { nonce: string }>();
    return results[0]?.nonce === nonce ? results.filter(r => r.id !== null) : undefined;
  });
  if (!records) return undefined;
  const scopes = new Map<string, Scope>();
  const groups = new Map<string, HospitalData[]>();
  for (const row of records) {
    const { family, label, start, end } = row;
    const key = scopeKey(row);
    scopes.set(JSON.stringify([key, label]), { family, label, start, end });
    const group = groups.get(key);
    if (group) group.push(unpack(row));
    else groups.set(key, [unpack(row)]);
  }
  for (const group of groups.values()) group.sort(byName);
  const projection = { nonce, scopes: [...scopes.values()], groups };
  projections.set(binding, projection);
  return projection;
}

function numeric(c: Component) {
  return c.status === "reported" && typeof c.value === "number" && Number.isFinite(c.value) ? c.value : null;
}
function printed(c: Component) {
  return numeric(c) !== null ? html(c.source_score || String(c.value)) : html(c.status === "suppressed" ? "Suppressed" : "Unavailable");
}
function link(params: Record<string, string>) {
  const qs = new URLSearchParams({ view: "infections" });
  for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
  return html(base + "?" + qs);
}
const option = (value: string, label: string, selected: string) =>
  `<option value="${html(value)}"${value === selected ? " selected" : ""}>${html(label)}</option>`;
const period = (s: Scope) => s.start + "/" + s.end;
const date = new Intl.DateTimeFormat("en-US", { month:"short", day:"numeric", year:"numeric", timeZone:"UTC" });
function periodLabel(s: Scope) {
  const year = s.start.slice(0,4);
  if (s.start === year + "-01-01" && s.end === year + "-12-31") return "Jan–Dec " + year;
  return `${date.format(new Date(s.start + "T00:00:00Z"))} to ${date.format(new Date(s.end + "T00:00:00Z"))}`;
}
const title = "Hospital infection comparisons";
function missing(message: string, status = 404) {
  return { status, title, content: `<h1>${title}</h1><p>${message}</p><p><a href="${base}">Open Data Commons</a></p>` };
}

// Every row uses this family and period's scale, including after a county or pair is selected.
function interval(components: Components, max: number) {
  const value = numeric(components.sir), lower = numeric(components.confidence_lower), upper = numeric(components.confidence_upper);
  if (value === null) return '<span class="hai-missing">No reported ratio</span>';
  const x = (v: number) => (3 + (v / max) * 194).toFixed(2);
  const tick = (v: number) => `<path class="hai-limit" d="M${x(v)} 6v8"/>`;
  const segment = lower !== null && upper !== null ? `<path class="hai-span" d="M${x(lower)} 10H${x(upper)}"/>` : "";
  return `<svg class="hai-interval" viewBox="0 0 200 20" preserveAspectRatio="none" aria-hidden="true"><path class="hai-track" d="M3 10H197"/><path class="hai-reference" d="M${x(1)} 0v20"/>${segment}${lower !== null ? tick(lower) : ""}${upper !== null ? tick(upper) : ""}<svg x="${Number(x(value)) - 2.7}" y="6.5" width="5.4" height="7" viewBox="0 0 6 6"><circle class="hai-estimate" cx="3" cy="3" r="3"/></svg></svg>`;
}

export async function infectionView(db: CommonsDb, params: URLSearchParams, binding: object = db.projections?.directoryDb ?? db) {
  const projection = await infectionProjection(db, binding);
  let scopes: Scope[];
  try {
    scopes = projection?.scopes ?? (await db.prepare(`SELECT DISTINCT ${scopeFields} ${active}
      ORDER BY end DESC,start DESC,family`).bind(dataset).all<Scope>()).results;
  } catch (error) {
    if (error instanceof Error && /no such table: (?:main\.)?commons_(records|sources)\b/.test(error.message)) scopes = [];
    else throw error;
  }
  if (!scopes.length) return missing("The reviewed CMS infection records are unavailable.");
  const family = params.get("family") || scopes[0]!.family;
  const periods = scopes.filter((s) => s.family === family);
  const scope = params.get("period") ? periods.find((s) => period(s) === params.get("period")) : periods[0];
  if (!scope) return missing(`This infection measure and reporting period are unavailable. <a href="${link({})}">See available measures</a>.`);
  const rows = projection?.groups.get(scopeKey(scope)) ?? (await db.prepare(`SELECT ${hospitalFields} ${active}
    AND json_extract(r.fields,'$.measure_family_id')=? AND r.period_start=? AND r.period_end=?
    ORDER BY name COLLATE NOCASE,ccn`).bind(dataset,family,scope.start,scope.end).all<Hospital>()).results.map(unpack).sort(byName);
  if (!rows.length) return missing("The reviewed CMS infection records are unavailable.");
  const county = params.get("county") || "", facility = params.get("facility") || "", peer = params.get("peer") || "";
  const designation = params.get("benchmark") || "";
  const geography = county ? rows.filter((r) => r.county === county) : rows;
  const cohort = geography.filter((r) => (!facility && !peer) || r.ccn === facility || r.ccn === peer);
  const matched = cohort.filter((r) => !designation || (r.designation ?? "unspecified") === designation);
  const pageSize = 12, pages = Math.max(1, Math.ceil(matched.length / pageSize));
  const page = Math.min(pages, Math.max(1, Number.parseInt(params.get("page") || "", 10) || 1));
  const visible = matched.slice((page - 1) * pageSize, page * pageSize);
  // A pin is a bookmark while browsing. Only an explicit pair changes the cohort.
  const pinned = !facility && !peer ? geography.find((r) => r.ccn === params.get("pin")) : undefined;
  const pin = pinned?.ccn || "";
  const selection = {family,period:period(scope),county,facility,peer,benchmark:designation,pin};
  const current = { ...selection, page: String(page) };
  const scale = Math.max(1, ...rows.flatMap((r) => [numeric(r.data.sir) ?? 0, numeric(r.data.confidence_upper) ?? 0, numeric(r.data.confidence_lower) ?? 0]));
  const axisMax = Math.ceil(scale);
  const source = rows[0]!;
  const families = [...new Map(scopes.map((s) => [s.family,s])).keys()].sort();
  const totals = new Map<string, number>();
  for (const r of cohort) totals.set(r.designation ?? "unspecified", (totals.get(r.designation ?? "unspecified") ?? 0) + 1);
  const categories = new Map<string, string>(comparisonLabels);
  for (const d of totals.keys()) if (!categories.has(d)) categories.set(d,d === "unspecified" ? "Not stated" : d);
  let offset = 0;
  const distribution = cohort.length ? `<svg class="hai-distribution" viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true">${[...categories.keys()].map((d, index) => {
    const width = (totals.get(d) ?? 0) * 100 / cohort.length;
    const part = `<rect x="${offset}" width="${width}" height="5" class="hai-tone-${index}" />`;
    offset += width;
    return part;
  }).join("")}</svg>` : "";
  const hidden = (key: string, value: string) => value ? `<input type="hidden" name="${key}" value="${html(value)}">` : "";
  const periodSelect = periods.length === 1 ? hidden("period",period(scope)) : `<label>Reporting period<select name="period">${periods.map((s) => option(period(s),periodLabel(s),period(scope))).join("")}</select></label>`;
  const familyLabel = (f: string) => familyLabels[f] || scopes.find((s) => s.family === f)!.label;
  const hospitalOptions = (selected:string) => option("","Any hospital",selected) + geography.map((r) => option(r.ccn,`${r.name}${r.closed ? " (closed)" : ""} · ${r.ccn}`,selected)).join("");
  const activeNames = [...new Set([facility,peer].filter(Boolean))].map((ccn) => rows.find((r) => r.ccn === ccn)?.name || ccn);
  const countyOptions = Object.entries(countyNames).sort((a,b) => a[1].localeCompare(b[1])).map(([fips,name]) => option(fips,name,county)).join("");
  const notes = (c: Component) => c.footnotes.length ? ` <span class="hai-notes">${c.footnotes.map((n) => html(footnoteText(dataset, n) ?? `CMS footnote ${n}, which its list does not explain.`)).join(" ")}</span>` : "";
  function pinAction(r: HospitalData) {
    let target: string, action: string;
    if (facility || peer) {
      const other = [facility, peer].find((id) => id && id !== r.ccn);
      target = link({ family, period: selection.period, county, pin: other || "" });
      action = "Unpin";
    } else if (pin && pin !== r.ccn) {
      target = link({ family, period: selection.period, county, facility: pin, peer: r.ccn });
      action = "Compare with pin";
    } else {
      target = link({ ...current, pin: pin ? "" : r.ccn });
      action = pin ? "Unpin" : "Pin for comparison";
    }
    return `<a class="hai-pin" href="${target}#infection-results" aria-label="${action} · ${html(r.name)}">${action}</a>`;
  }
  const closed = cohort.filter((r) => r.closed).length, open = cohort.length - closed;
  const hospitalTotal = closed ? `${open} open ${open === 1 ? "hospital" : "hospitals"} · ${closed} closed` : `${open} ${open === 1 ? "hospital" : "hospitals"}`;
  const table = visible.map((r) => {
    const {sir,confidence_lower:lo,confidence_upper:hi} = r.data;
    const sharedNotes = sir.footnotes.length > 0 && [lo,hi].every((c) => c.footnotes.join("|") === sir.footnotes.join("|"));
    const record = `${base}?${html(new URLSearchParams({view:"records",id:r.id}).toString())}`;
    return `<li class="hai-row"><div class="hai-name"><a href="${record}">${html(r.name)}</a><small>${html(countyFull(r.county))} · CCN ${html(r.ccn)}${r.closed ? " · " + html(r.closed) : ""}</small>${r.filed ? `<small>Filed as ${html(r.filed)}</small>` : ""}${pinAction(r)}</div>
      <div class="hai-plot">${interval(r.data,axisMax)}</div><div class="hai-values"><strong>${printed(sir)}</strong>${notes(sir)}<small>Lower ${printed(lo)}${sharedNotes ? "" : notes(lo)} · Upper ${printed(hi)}${sharedNotes ? "" : notes(hi)}</small></div>
      <span class="hai-classification">${html(r.designation ?? "Not stated")}</span></li>`;
  }).join("");
  return {
    status: 200, title,
    content: `<div class="hai-page"><h1>${title}</h1>
      <nav class="hai-families" aria-label="Infection measure">${families.map((f) => `<a href="${link({family:f,county,facility,peer})}"${f === family ? ' aria-current="page"' : ""}>${html(familyLabel(f))}</a>`).join("")}</nav>
      <form class="hai-family-picker" action="${base}">${hidden("view","infections")}${hidden("county",county)}${hidden("facility",facility)}${hidden("peer",peer)}<label>Infection measure<select name="family">${families.map((f) => option(f,familyLabel(f),family)).join("")}</select></label><button class="button secondary">View</button></form>
      <section class="hai-summary"><h2>${html(scope.label)}</h2><p>${html(periodLabel(scope))} · ${hospitalTotal} · ${html(county ? (countyNames[county] || county) + " County" : "Delaware Valley")}</p>
      <h3>CMS national benchmark comparison</h3>${distribution}<nav class="hai-benchmarks" aria-label="Filter by CMS national benchmark comparison">${[...categories].map(([d,label], index) => `<a class="hai-bench hai-tone-${index}" href="${link({...selection,benchmark:d === designation ? "" : d})}"${d === designation ? ' aria-current="true"' : ""}${d === "Not Available" ? ' aria-describedby="hai-unavailable"' : ""}><b>${totals.get(d) ?? 0}</b><span>${html(label)}</span></a>`).join("")}</nav>
      </section>
      <div class="hai-tools"><form method="get" action="${base}">${hidden("view","infections")}${hidden("family",family)}${periodSelect}<label>County<select name="county">${option("","All counties",county)}${countyOptions}</select></label><button class="button secondary">Apply</button></form>
      <details class="hai-pair"><summary>Compare hospitals${activeNames.length ? ` (${activeNames.length})` : ""}</summary><form method="get" action="${base}">${hidden("view","infections")}${hidden("family",family)}${hidden("period",period(scope))}${hidden("county",county)}<label>First hospital<select name="facility">${hospitalOptions(facility || pin)}</select></label><label>Second hospital<select name="peer">${hospitalOptions(peer)}</select></label><button class="button primary">Compare</button></form></details>
      ${county || activeNames.length || designation ? `<a href="${link({family,period:period(scope)})}">Clear filters</a>` : ""}</div>
      <section class="hai-results" id="infection-results"><h2>Standardized infection ratios</h2><p class="hai-key">Scale 0–${axisMax} · Dashed reference at 1</p>
      ${pinned ? `<p class="hai-applied"><strong>Pinned · ${html(pinned.name)}</strong> · Select another hospital to compare. <a href="${link({...current,pin:""})}#infection-results">Unpin</a></p>` : ""}
      ${activeNames.length ? `<p class="hai-applied">Pinned · ${activeNames.map(html).join(" · ")} <a href="${link({family,period:period(scope),county})}#infection-results">Return to all hospitals</a></p>` : ""}
      ${designation ? `<p class="hai-applied">CMS comparison · ${html(designation)} <a href="${link({...selection,benchmark:""})}">Show all comparisons</a></p>` : ""}
      ${table ? `<div class="hai-columns" aria-hidden="true"><span>Hospital</span><div class="hai-axis"><span>0</span><span>${axisMax}</span></div><span>Ratio and limits</span><span>CMS comparison</span></div><ul class="hai-list">${table}</ul>` : `<p>No hospital records match this selection. <a href="${link({family,period:period(scope)})}">Show all hospitals for this measure</a>.</p>`}
      ${pages > 1 ? `<nav class="hai-pager" aria-label="Hospital pages">${page > 1 ? `<a href="${link({...selection,page:String(page-1)})}">Previous hospitals</a>` : ""}<span>${(page-1)*pageSize+1}–${Math.min(page*pageSize,matched.length)} of ${matched.length}</span>${page < pages ? `<a href="${link({...selection,page:String(page+1)})}">Next hospitals</a>` : ""}</nav>` : ""}</section>
      <details class="figure-source"><summary>Source and chart key</summary>
        <p>Points show CMS ratios. End marks show reported confidence limits.</p>
        <p id="hai-unavailable">Unavailable means CMS did not report a national benchmark comparison for this measure and period.</p>
        <p class="hai-source">${html(source.publisher)} · ${externalLink(source.url,source.title)} · <a href="https://data.cms.gov/provider-data/dataset/y9us-9xdf">CMS footnote crosswalk</a>${source.attribution ? `<br>${html(source.attribution)}` : ""}</p></details></div>`,
  };
}
