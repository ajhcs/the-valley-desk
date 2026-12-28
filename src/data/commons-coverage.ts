import { sectionChoices } from "./commons-nav";
import type { CommonsDb } from "./commons";
import { count, externalLink, html } from "../ingest/public-directory-ui";
import { countyLabel, countyNames, opensWithoutFilters, QueryError, toCsv } from "./commons-query";
import { geographicFrame } from "./coverage-geography";
import { coverageStep, timeDirectory } from "./commons-telemetry";
import { institutionFrame, type DirectoryContext } from "./coverage-institutions";
import { hospitalFrame } from "./coverage-hospitals";
import { organizationFrame, serviceFrame } from "./coverage-organizations";
import { serviceSiteIds } from "./service-sites";
import { history } from "./coverage-history";
import { acsEstimateScope, all, associationCounties, selection, summarize, units, type Choice, type Group, type Selection } from "./coverage-model";

const geographic = (s: Selection) => ["county", "municipality", "tract"].includes(s.unit);
const isSite = (s: Selection) => s.unit === "hospital" || s.unit === "other";
// These two geography results mean there is no row to inspect. Keep
// their exact queries in the exports. A withheld, zero, or grouped row
// still has a record and its link belongs in the evidence inventory.
const emptyPoint = (result: string) => result === "No observation" || result === "PA survey unavailable";
const api = "/api/data/v1/coverage";
const base = "/discover/data";
const gazetteer = "https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.2024.html";

export async function researchCoverage(db: CommonsDb, params: URLSearchParams, directory: DirectoryContext = {}, exportAll = false, isCsv = exportAll) {
  const s = selection(params);
  if ((s.period || s.find) && !geographic(s) || s.list && s.unit !== "service")
    throw new QueryError("This filter does not apply to the selected unit.");
  if (db.trace) {
    db.trace.coverageUnit = s.unit;
    // Record the validated selection before a read can fail. Only the API serves CSV.
    db.trace.coverageMode = isCsv ? "csv" : s.id ? "detail" : "list";
  }
  const frame = await (s.unit === "institution" ? timeDirectory(db.trace, institutionFrame(directory, s)) : isSite(s) ? hospitalFrame(db, s) : s.unit === "service" ? serviceFrame(db, s) :
    s.unit === "organization" ? organizationFrame(db, s) : geographicFrame(db, s, exportAll));
  const result = summarize(frame, s, exportAll);
  if (!result.rows.length) delete result.history;
  if (s.id && result.rows.length && (geographic(s) || s.unit === "organization")) {
    const county = result.rows.length === 1 ? result.rows[0]!.county : s.county || undefined;
    const work = history(db, [{ subject: s.id, scope: s.unit }], county);
    result.history = await (geographic(s) ? coverageStep(db.trace, "history", work) : work);
  }
  const geoid = (s.id || s.q).replace(/^tract:/, "");
  if (s.unit === "tract" && /^\d{11}$/.test(geoid) && !result.total && !s.show &&
      countyNames[geoid.slice(0,5)] && (!s.county || s.county === geoid.slice(0,5)) &&
      !frame.rows.some(r => r.id === "tract:" + geoid)) {
    const id = "tract:" + geoid;
    const [prior] = await coverageStep(db.trace, "boundary",
      all<{id: string}>(db, "SELECT id FROM geographies WHERE id=? AND county_fips=? AND type='tract'", id, geoid.slice(0,5)));
    if (prior) {
      result.history = await coverageStep(db.trace, "history", history(db, [{ subject: id, scope: "tract" }], geoid.slice(0,5)));
      result.outside = geoid + " is outside the 2024 tract list. These records are excluded from the coverage totals. Check boundary changes before comparing years.";
    }
  }
  return result;
}
type Coverage = Awaited<ReturnType<typeof researchCoverage>>;

export async function coverageApi(db: CommonsDb, params: URLSearchParams, directory: DirectoryContext = {}) {
  const format = params.get("format") || "json";
  if (!["csv", "json"].includes(format)) throw new QueryError("Choose JSON or CSV.");
  const scope = params.get("scope") || "page";
  if (scope !== "page" && (scope !== "all" || format !== "csv")) throw new QueryError("Use scope=all only for CSV exports.");
  const data = await researchCoverage(db, params, directory, scope === "all", format === "csv");
  const headers = { "access-control-allow-origin": "*", "cache-control": "no-store" };
  if (format === "json") return Response.json(data, { headers });
  const rows = data.rows.map(r => ({ ...r, unit: data.filters.unit, question: data.question.label,
    coverage_found: data.summary.found, coverage_total: data.summary.total, coverage_county: data.summary.county,
    limitation: data.limitation, sources: data.sources?.filter(d => r.evidence.some(e => e.source === d.id)) }));
  return new Response(toCsv(rows, ["unit", "id", "name", "county", "context", "question", "found", "result",
    "missing", "next", "evidence", "href", "limitation", "sources", "coverage_found", "coverage_total", "coverage_county"]), { headers: { ...headers,
    "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="research-coverage.csv"' } });
}

function url(s: Selection, changes: Partial<Selection> = {}, endpoint = "") {
  const p = new URLSearchParams(endpoint ? { format: endpoint } : { view: "coverage" });
  for (const [key, value] of Object.entries({ ...s, ...changes })) {
    if (value && !(key === "page" && value === 1)) p.set(key, String(value));
  }
  return html((endpoint ? api : base) + "?" + p);
}
const option = (choice: Choice, active: string) =>
  `<option value="${html(choice.id)}"${choice.id === active ? " selected" : ""}>${html(choice.label)}</option>`;
const pct = (g: Pick<Group, "found" | "total">) => g.total ? (g.found / g.total * 100).toFixed(1) + "%" : "—";
function unitLabel(s: Selection) {
  return s.unit === "service" && s.list !== "service-sites" && !serviceSiteIds.has(s.list) ? "Place records" : units[s.unit];
}

function controls(data: Coverage) {
  const s = data.filters;
  const organizations = s.unit === "organization";
  const counties = Object.entries(organizations ? associationCounties : countyNames).map(([id,label]) => ({ id, label }));
  const placeholder = isSite(s) ? "Hospital, city, ZIP or provider ID" : s.unit === "tract" ? "Tract number or GEOID" :
    s.unit === "institution" ? "Name, alias or town" : s.unit === "organization" ? "Name or subject ID" : s.unit === "service" ? "Name, street, city or ZIP" : "Name or FIPS code";
  const hidden = `<input type="hidden" name="view" value="coverage"><input type="hidden" name="unit" value="${s.unit}">`;
  const show = [{id:"",label:"All results"},{id:"found",label:"Evidence found"},{id:"gaps",label:"Evidence gaps"},
    {id:"one",label:"One missing input"}];
  const options = data.questions.map(q => option(q, data.question.id)).join("");
  const selected = s.question.startsWith("domains:") ? s.question.slice(8).split(",") : [];
  const choices = Object.entries(units).map(([unit, label]) =>
    `<a href="${base}?view=coverage&amp;unit=${unit}${unit === "service" ? "&amp;list=service-sites" : ""}${countyNames[s.county] ? "&amp;county=" + s.county : ""}"${unit === s.unit ? ' aria-current="page"' : ""}>${label}</a>`).join("");
  return `<nav class="comparison-menu" aria-label="Research unit">${sectionChoices("Research unit", units[s.unit], choices)}</nav>
    <form class="cv-controls" id="cv-controls" action="${base}#cv-results" method="get">${hidden}
      <label>Research question<select name="question">${options}</select></label>
      ${data.periods?.length ? `<label>Period<select id="cv-period" name="period">${data.periods.map(id => option({ id, label: id || "Not stated" }, s.period)).join("")}</select></label>` : ""}
      ${data.lists ? `<label>Source list<select name="list">${option({ id:"service-sites", label:"Service sites only" }, s.list)}${option({id:"", label:"All place records"}, s.list)}${data.lists.map(l => option(l, s.list)).join("")}</select></label>` : ""}
      <label>County<select name="county"><option value="">${organizations ? "All source addresses" : "All nine counties"}</option>${counties.map(c => option(c, s.county)).join("")}</select></label>
      <label>Find a location or ID<input type="search" name="q" maxlength="120" placeholder="${placeholder}" value="${html(s.q || s.id)}"></label>
      <label>Show<select name="show">${show.map(c => option(c,s.show)).join("")}</select></label>
      <button name="apply" value="question">Check coverage</button></form>
    ${data.domains?.length ? `<details class="cv-find"><summary>Choose my own hospital criteria</summary>
      <fieldset><legend>Require evidence in every checked domain</legend>
        ${data.domains.map(d => `<label><input type="checkbox" form="cv-controls" name="require" value="${html(d.id)}"${selected.includes(d.id) ? " checked" : ""}> ${html(d.label)}</label>`).join("")}
      </fieldset><button class="button primary" form="cv-controls" name="apply" value="domains">Check selected domains</button></details>` : ""}
    ${geographic(s) ? `<details class="cv-find" id="measure-search"${s.find ? " open" : ""}><summary>Ask about another measure</summary>
      <form class="commons-search" action="${base}#measure-search" method="get">${hidden}
        <input type="hidden" name="county" value="${s.county}"><input type="hidden" name="q" value="${html(s.q)}"><input type="hidden" name="id" value="${html(s.id)}">
        <label class="sr-only" for="cv-find">Measure keywords</label><input id="cv-find" type="search" name="find" value="${html(s.find)}" required maxlength="100" placeholder="Try asthma or disability"><button>Find measures</button></form>
      ${s.find ? data.suggestions?.length ? `<p>Choose a measure to check coverage. Showing up to 20 matches.</p><ul>${data.suggestions.map(c =>
        `<li><a href="${url(s,{question:"measure:" + c.id,find:"",period:"",page:1})}#cv-results">${html(c.label)}</a></li>`).join("")}</ul>` :
        "<p>No matching measure at this level. Try fewer words or choose a different geography.</p>" : ""}</details>` : ""}`;
}

function comparison(data: Coverage) {
  const s = data.filters;
  if (data.referenceOnly) {
    const poverty = data.question.id === "poverty_positive_base";
    const question = poverty ? "poverty_positive_base" : "six_acs_totals";
    const href = url(s, {unit:"tract",question,period:"",show:"",q:"",find:"",id:"",page:1});
    return `<p class="cv-insight">The list covers ${count(data.summary.total)} county ${data.summary.total === 1 ? "subdivision" : "subdivisions"}. <a href="${href}#cv-results">Check the ${poverty ? "poverty rate" : "six totals"} by census tract</a></p>`;
  }
  const gaps = data.summary.total - data.summary.found;
  const one = data.priorities.reduce((n, item) => n + item.sole_gap, 0);
  const oneLink = one && isSite(s) && data.priorities.length > 1
    ? `<p class="cv-insight"><a href="${url(s,{show:"one",q:"",page:1,id:""})}#locations">${count(one)} of ${count(gaps)} sites with gaps</a> ${one === 1 ? "lacks" : "lack"} just one input.</p>` : "";
  const scope = s.unit === "service" ? data.description : s.unit === "organization"
    ? "A filing counts under its reported mailing county. When that county is missing, the filing stays unassigned." : "";
  const earlier = s.question === "diabetes_2023" && gaps && (!s.county || s.county.startsWith("42"))
    ? `<p class="cv-insight">Pennsylvania lacks a comparable 2023 survey estimate. <a href="${url(s,{question:"diabetes_2022",show:"",page:1})}#cv-results">Check the 2022 survey</a></p>` : "";
  const field = s.unit === "service" && {coordinates:"coordinates",address:"a street address",dated:"a record date"}[data.question.id];
  const singular = data.summary.found === 1;
  const criterion = field ? `${singular ? "has" : "have"} ${field}` : singular ? "meets the criteria" : "meet the criteria";
  return `<div class="cv-figure">
    <section class="cv-summary"><h2>${s.county === "unassigned" ? "County unassigned" : s.county ? html(countyLabel(s.county)) + " County" : s.unit === "organization" ? "All source addresses" : "Delaware Valley"} · ${unitLabel(s)}</h2>
      <strong>${pct(data.summary)} <small>coverage</small></strong>
      <p class="cv-count">${data.summary.total ? `${count(data.summary.found)} of ${count(data.summary.total)} ${criterion}` : "No entries in this selection"}</p>
      ${oneLink}${earlier}
      ${scope ? `<p class="cv-insight">${html(scope)}${s.unit === "service" && !s.list ? ` <a href="${url(s,{list:"service-sites",show:"",id:"",q:"",page:1})}#cv-results">Check service sites only</a>` : ""}</p>` : ""}
      <details class="figure-source"><summary>What counts</summary>${s.unit === "service" ? "" : `<p>${html(data.description)}</p>`}<p class="muted">${html(data.limitation)}</p></details>
      ${gaps ? `<a class="commons-action" href="${url(s,{show:"gaps",q:"",page:1,id:""})}#locations">Review ${count(gaps)} ${gaps === 1 ? "gap" : "gaps"} →</a>` : ""}
    </section>
    <section class="cv-counties"><h2>Coverage by county</h2>
      ${data.counties.map(g => `<a href="${url(s,{county:g.county === s.county ? "" : g.county,id:"",page:1,q:"",show:""})}"${g.county === s.county ? ' aria-current="true"' : ""}>
        <span>${countyNames[g.county]}</span><svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">
          <rect width="100" height="8"/><rect width="${g.total ? g.found / g.total * 100 : 0}" height="8"/></svg>
        <span>${count(g.found)} / ${count(g.total)}</span><b>${pct(g)}</b></a>`).join("")}
    </section></div>`;
}

function priorities(data: Coverage) {
  if (data.filters.unit === "service") return listBreakdown(data);
  if (!data.priorities.length || data.referenceOnly) return "";
  const top = data.priorities[0]!;
  const s = data.filters;
  return `<details class="cv-priority"><summary>Collection priorities · ${html(top.need)} <b>${count(top.sole_gap)} with one gap</b></summary>
    <p>Ranked by how many entries lack only this input, then by total gaps. Check eligibility and source restrictions first. These counts describe potential gains.</p>
    <ol>${data.priorities.map(p => `<li>${html(p.need)} · ${count(p.sole_gap)} sole gaps · ${count(p.gaps)} missing overall</li>`).join("")}</ol>
    <a href="${url(s,{show:"one",q:"",id:"",page:1})}#locations">Show entries missing one input</a></details>`;
}

function listBreakdown(data: Coverage) {
  if (!data.listCounts || data.listCounts.length < 2) return "";
  const labels = new Map(data.lists?.map(l => [l.id, l.label]));
  const sorted = [...data.listCounts].sort((a,b) => (b.total - b.found) - (a.total - a.found) || b.total - a.total);
  const empty = sorted.filter(r => !r.found);
  const missingTotal = data.summary.total - data.summary.found;
  const note = empty.length && missingTotal > 1
    ? `${count(empty.reduce((n, r) => n + r.total, 0))} of ${count(missingTotal)} gaps come from ${empty.length === 1 ? "one list" : count(empty.length) + " lists"} with no values for this field.`
    : missingTotal ? "Select a missing count to review those entries." : "Every entry in these lists has this field.";
  return `<section class="cv-lists"><h2>${html(data.question.label)} by source list</h2>
    <p class="muted">${note}</p>
    <table><thead><tr><th scope="col">Source list</th><th scope="col">Reported</th><th scope="col">Missing</th><th scope="col">Coverage</th></tr></thead>
      <tbody>${sorted.map(r => {
        const link = (show: string) => url(data.filters, {list:r.id,show,q:"",id:"",page:1});
        const missing = r.total - r.found;
        return `<tr><th scope="row"><a href="${link("")}#cv-results">${html(labels.get(r.id) ?? r.id)}</a></th>
          <td>${count(r.found)} / ${count(r.total)}</td>
          <td>${missing ? `<a href="${link("gaps")}#locations" aria-label="Review ${count(missing)} missing ${missing === 1 ? "entry" : "entries"} for ${html(labels.get(r.id) ?? r.id)}">${count(missing)}</a>` : "0"}</td><td>${pct(r)}</td></tr>`;
      }).join("")}</tbody></table></section>`;
}

function inventory(data: Coverage) {
  if (!data.history) return "";
  const subject = data.rows.length === 1 ? data.rows[0]!.name : data.filters.id || data.filters.q;
  // Keep each exact return or provider ID inside its source. A long IRS series
  // should not push every other reporting domain below dozens of identical headings.
  const groups = new Map<string, typeof data.history>();
  for (const h of data.history) {
    const key = JSON.stringify([h.track, h.id, h.scope, h.revision]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(h);
  }
  const dates = (first?: string | null, last?: string | null) =>
    html([first, last !== first && last].filter(Boolean).join(" – ") || "Period not stated");
  return `<section id="source-history" class="cv-history"><h2>Source history · ${html(subject)}</h2>
    <a href="#locations">Return to the evidence inventory</a>
    ${isSite(data.filters) && data.filters.id && data.question.id !== "cms_three_series" ?
      ` · <a href="${url(data.filters,{question:"cms_three_series",show:"",q:"",page:1})}#locations">Check three years of CMS provider reports</a>` : ""}
    <p class="muted">${data.history.length ? "Dates span the linked records, including gaps. Counts refer to rows. Open a source to check versions, units and reporting scope." :
      "No dated series linked in the active sources. Check the publisher for period and scope."}</p>
    ${[...groups.values()].map(entries => {
      const h = entries[0]!;
      const range = entries.flatMap(e => [e.first,e.last]).filter((d): d is string => !!d).sort();
      return `<details><summary>${html(h.title)} · ${dates(range[0],range.at(-1))}
        <small>${html(h.scope.replaceAll("_"," "))}${entries.length > 1 ? " · " + count(entries.length) + " linked records" : ""}</small></summary>
        ${entries.map(e => `<p><a href="${html(e.href)}">Inspect rows</a> · ${html(e.subject)} · ${dates(e.first,e.last)} ·
          ${count(e.periods)} dated ${e.periods === 1 ? "period" : "periods"} · ${count(e.reported)} of ${count(e.total)} rows reported · ${count(e.suppressed)} suppressed</p>`).join("")}
        <p>${externalLink(h.source_url,h.publisher)} · Revision ${html(h.revision)}</p>
        ${h.notice ? `<p>${html(h.notice)}</p>` : ""}</details>`;
    }).join("")}</section>`;
}

function locations(data: Coverage) {
  const s = data.filters;
  const start = (s.page - 1) * data.page_size;
  const page = (n: number, label: string) => `<a href="${url(s,{page:n})}#locations">${label}</a>`;
  // An obsolete page number must not chain through every empty page
  // below it. Keep the filters and jump straight to available results.
  const pastEnd = s.page > 1 && !data.rows.length;
  const last = Math.max(1, Math.ceil(data.total / data.page_size));
  const previous = pastEnd ? page(last, last === 1 ? "First page" : "Last page")
    : s.page > 1 ? page(s.page - 1, "← Previous") : "";
  const single = data.rows.length === 1;
  return `<section id="locations"><div class="commons-section-head"><h2>${s.id ? "Evidence inventory" : unitLabel(s)}</h2>
      <div>${s.unit !== "service" && data.total > data.page_size && data.total <= 5000 ?
        `<a href="${url(s,{page:1},"csv")}&amp;scope=all">All ${count(data.total)} CSV</a>` : ""}
        ${pastEnd ? "" : `<a href="${url(s,{},"csv")}">Page CSV</a><a href="${url(s,{},"json")}">JSON</a>`}</div></div>
    <p class="muted">${data.outside ? html(data.outside) : data.rows.length ? `${count(start + 1)}–${count(start + data.rows.length)} of ${count(data.total)} results.${data.referenceOnly ? "" : " Search and status filters leave the county totals unchanged."}` :
      "No matching entries on this page. This does not establish a zero value."}
      ${s.id || s.q || s.show || s.page > 1 ? `<a href="${url(s,{id:"",q:"",show:"",page:1})}#locations">Clear filters</a>` : ""}</p>
    ${data.rows.map(r => `<details class="cv-row"${single ? " open" : ""}><summary>
      <span>${html(r.name)}<small>${r.county ? html(countyLabel(r.county)) + " County" : "County unassigned"} · ${html(r.context)}</small></span>
      ${data.referenceOnly ? '<b class="muted">Reference only</b>' : `<b class="${r.found ? "cv-found" : "cv-gap"}">${html(r.result)}</b>`}</summary>
      <div class="cv-details">${s.unit === "institution" ? "<strong>Institution-wide listings</strong>" : ""}<div class="cv-evidence">${r.evidence.map(e => `<div>
        ${e.href && !(geographic(s) && emptyPoint(e.result)) ? `<a href="${html(e.href)}">${html(e.label)}</a>` : html(e.label)}
        <strong>${html(e.result)}</strong>${e.period ? `<small>${html(e.period)}</small>` : ""}${e.scope ? `<small>${html(e.scope)}</small>` : ""}
        ${e.reason ? `<small>${html(e.reason)}</small>` : ""}
        ${e.interval ? `<small>${html(e.interval)}</small>` : ""}
      </div>`).join("")}</div>${s.unit === "institution" ? "" : `<p><b>Next step</b> · ${html(r.next)}</p>`}
      <p>${!s.id && s.unit !== "service" && s.unit !== "institution" ? `<a class="commons-action" href="${url(s,{id:r.id,county:r.county || "unassigned",page:1,q:"",show:""})}#source-history">Inspect source history →</a>` : ""}
        ${r.href ? `<a href="${html(r.href)}">${isSite(s) ? "Site checklist and sources" : s.unit === "institution" ? "Institution profile" : "Publisher entry (JSON)"}</a>` : ""}</p></div>
    </details>`).join("")}
    ${inventory(data)}
    <nav class="cv-pages" aria-label="Coverage pages">${previous}${start + data.page_size < data.total ? page(s.page + 1,"Next →") : ""}</nav></section>`;
}

async function coverageOverview(db: CommonsDb, data: Coverage) {
  // Inventory counts come from release headers. A source can describe many
  // hospitals, so neither file counts nor inventory sizes enter the site rate.
  const inventory = await all<{kind: string; n: number}>(db, `SELECT kind, count(*) n FROM datasets d
    WHERE NOT EXISTS (SELECT 1 FROM commons_sources s WHERE s.source_id = substr(d.id,10) AND s.active=0)
    GROUP BY kind UNION ALL SELECT 'sources', count(*) FROM commons_sources WHERE active=1
    UNION ALL SELECT 'drugs',json_extract(about,'$.counts.drug_price_drugs') FROM code_meaning_release WHERE id=1
    UNION ALL SELECT 'codes',json_extract(about,'$.counts.code_meanings') FROM code_meaning_release WHERE id=1
    UNION ALL SELECT 'audits', json_extract(e.body,'$.audits.count')
      FROM commons_unified_release r JOIN commons_entities e ON e.generation=r.generation
      WHERE r.id=1 AND e.kind='340b' AND e.id=''`);
  const size = (key: string) => count(inventory.find(row => row.kind === key)?.n ?? 0);
  const { total, found } = data.summary;
  const one = data.priorities.reduce((n, p) => n + p.sole_gap, 0);
  const unit = (id: keyof typeof units, label: string, question = "", list = "") =>
    `<a href="${url(data.filters, {unit:id, question, list})}">${label}</a>`;
  const view = (id: string, name: string) => `<a href="${base}?view=${id}">${name}</a>`;
  const panels = [
    ["Places and measures", size("observations") + " datasets with observations",
      [unit("county","Counties"),unit("municipality","Municipalities"),unit("tract","Census tracts"),view("measures","Measure catalog")]],
    ["Services and organizations", size("places") + " location datasets",
      [unit("service","Service sites","","service-sites"),unit("service","All location lists"),unit("institution","Institutions"),unit("organization","Organizations")]],
    ["Prices and medicines", inventory.some(r => r.kind === "codes" && r.n)
      ? `${size("codes")} billing codes, including ${size("drugs")} with drug price comparisons`
      : "Check which files, codes and drugs are included",
      [unit("hospital","Indexed price files","full_indexed"),unit("hospital","Rate comparisons","published_schedule"),
        view("drug-prices","Drug prices"),view("codes","Billing codes"),view("340b","340B")]],
    ["Records and reporting", size("sources") + " active sources for reviewed records",
      [view("records","Source records"),unit("other","Other roster sites"),unit("hospital","Form 990 links","live_990"),
        view("340b#audits", inventory.some(r => r.kind === "audits" && r.n) ? `${size("audits")} HRSA audits` : "HRSA audits"),
        view("hospital-coverage","Hospital evidence and downloads")]],
  ] as const;
  const title = "Data coverage";
  return { status: 200, title, content: `<div class="cv cv-overview">
    <header class="commons-title"><h1>${title}</h1></header>
    <p>See which places, providers and services each source covers.</p>
    <div class="cv-index">${panels.map(([name,desc,links]) => `<section><h2>${name}</h2><p>${desc}</p>
      <div>${links.join("")}</div></section>`).join("")}</div>
    <section class="cv-hospital-summary"><div>
      <h2>Hospital reporting</h2>
      <strong>${count(found)} of ${count(total)} inpatient sites</strong>
      <p>These sites have financial data, numeric prices, quality measures and bed or utilization figures. Reports may cover an entire provider or organization.</p>
      <a href="${url(data.filters)}">Check all four categories</a>
      ${one ? `<a href="${url(data.filters,{show:"one"})}#locations">See ${count(one)} ${one === 1 ? "site" : "sites"} missing one category</a>` : ""}
    </div><div><h2>Sites with evidence</h2>
      ${[["finance","Finances"],["prices","Prices"],["quality","Quality"],["capacity","Capacity"]].map(([id,name]) => {
        const label = data.domains?.find(d => d.id === id)?.label;
        const n = total - (data.priorities.find(p => p.need === label)?.gaps ?? 0);
        return label ? `<a class="cv-progress" href="${url(data.filters,{question:id})}"><span>${name}</span>
          <progress value="${n}" max="${total || 1}" aria-label="${name}"></progress><b>${count(n)} / ${count(total)}</b></a>` : "";
      }).join("")}</div></section></div>` };
}

export async function coverageView(db: CommonsDb, params: URLSearchParams, directory: DirectoryContext = {}) {
  const data = await researchCoverage(db, params, directory);
  if (opensWithoutFilters(params, "view")) return coverageOverview(db, data);
  const title = unitLabel(data.filters) + " coverage";
  const s = data.filters;
  const sources = data.sources?.map(d => `<p>${externalLink(d.source_url,d.title)} · ${html(d.publisher)}${d.source_updated ? " · Publisher update " + html(d.source_updated) : ""}<br>${html(d.citation)} ${html(d.notice)}</p>`).join("") ?? "";
  const acs = s.question.startsWith("measure:acs-") && s.period ? acsEstimateScope(s.period) : "";
  const widerPeriod = s.unit === "municipality" && acs === "ACS one-year estimate"
    ? data.periods?.find(p => p === (Number(s.period) - 4) + "-" + s.period) : undefined;
  return { status: 200, title, content: `<div class="cv">
    <header class="commons-title"><h1>${title}</h1><a href="${base}?view=coverage&amp;unit=${s.unit}">Reset filters</a></header>
    ${data.referenceOnly ? '<p class="data-notice">This is a list of Census subdivisions. Municipal estimates are unavailable. A gap here says nothing about conditions in the municipality.</p>' : ""}
    ${controls(data)}
    ${s.find ? "" : `<div id="cv-results">
      <p class="cv-question">${html(data.question.label)}${s.period ? " · " + html(s.period) : ""}${acs ? " · " + acs : ""}${s.list && s.list !== "service-sites" ? " · " + html(data.lists?.find(l => l.id === s.list)?.label ?? "") : ""} <a href="#cv-controls">Change question</a></p>
      ${widerPeriod ? `<p class="cv-insight">The one-year ACS series covers only larger municipalities. For the five-year estimate, choose ${html(widerPeriod.replace("-", "–"))} under <a href="#cv-period">Period</a>.</p>` : ""}
      ${s.q || s.id || s.show ? locations(data) + comparison(data) + priorities(data) : comparison(data) + priorities(data) + locations(data)}</div>`}
    <details class="commons-disclosure"><summary>Sources and limitations</summary>
      <p>Coverage reflects the current Commons release. The share counts entries with evidence for this question. Missing or suppressed information never counts as a reported zero.</p>
      ${geographic(s) ? `<p>${externalLink(gazetteer,"2024 US Census Gazetteer")} · Tracts and county subdivisions use the 2024 boundaries. Older IDs outside that list are excluded. This product is not endorsed or certified by the Census Bureau.</p>` : ""}
      ${isSite(s) ? `<p><a href="${base}?view=hospital-coverage">Hospital roster, reporting domains and evidence links</a>. The inpatient denominator includes lookups and program exclusions. Held and excluded domains are omitted from collection priorities.</p>` : ""}
      ${s.unit === "organization" ? `<p><a href="${base}?view=records">Reviewed records and publishers</a></p>` : ""}
      ${sources}</details></div>` };
}
