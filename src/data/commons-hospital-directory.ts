import { icon, iconSymbols, iconUse, type IconName } from "../ingest/public-directory-icons";
import { count, html, searchInput } from "../ingest/public-directory-ui";
import { recordTrackLabel } from "./commons-records-view";
import type { CommonsDb } from "./commons";
import { QueryError, countyNames } from "./commons-query";
import { countyParam, hospitalCsv, hospitalDirectoryData, unifiedReader } from "./commons-unified";

// The Hospitals page and one page per hospital, both read from the unified Commons cards
// (the same answers as /api/data/v1/hospitals), so the page and the API never disagree.

const base = "/discover/data";
const api = "/api/data/v1";
type Row = Record<string, unknown>;

const typeLabels: Record<string, string> = {
  acute: "Acute care", cancer: "Cancer", childrens: "Children’s", critical_access: "Critical access", psychiatric: "Psychiatric",
  rehabilitation: "Rehabilitation", long_term: "Long-term care", veterans: "Veterans Affairs", defense: "Military",
  federal: "Federal", state_institution: "State institution", transplant: "Transplant program", unit: "Part of another hospital", other: "Other",
};
const typeChoices = ["acute", "cancer", "childrens", "psychiatric", "rehabilitation", "long_term", "veterans", "transplant"] as const;
const showChoices = [["open", "Open hospitals"], ["former", "Closed and programs"], ["all", "All, past and present"]] as const;
const dataKinds: [string, IconName, string][] = [
  ["prices", "hospital-prices", "Price file"],
  ["program_340b", "hospital-340b", "340B"],
  ["drug_prices", "hospital-drugs", "Drug prices"],
  ["finances", "hospital-finances", "Finances"],
  ["quality", "hospital-quality", "Quality"],
];
const sortChoices = [["name", "Name"], ["county", "County"], ["stars", "Star rating"]] as const;

export const hospitalPath = (id: string) => `${base}?view=hospital&id=${encodeURIComponent(id)}`;
const relative = (href: unknown, origin: string) => typeof href === "string" ? (href.startsWith(origin) ? href.slice(origin.length) : href) : "";
const stars = (n: unknown) => typeof n === "number" ? `${n} of 5 stars` : "";

function select(name: string, label: string, choices: readonly (readonly [string, string])[], chosen: string, all?: string) {
  const options: (readonly [string, string])[] = [...(all ? [["", all] as const] : []), ...choices];
  return `<label${chosen && (all || chosen !== choices[0]?.[0]) ? ' class="is-set"' : ""}><span class="sr-only">${label}</span><select form="research-form" name="${name}">${options
    .map(([v, n]) => `<option value="${html(v)}"${v === chosen ? " selected" : ""}>${html(n)}</option>`).join("")}</select></label>`;
}

const anchors: Record<string, string> = { prices: "prices", drug_prices: "drugs", program_340b: "program-340b", quality: "quality", finances: "finances" };
const available = (row: Row, key: string) => Boolean((row.data as Row | undefined)?.[key]);

function marks(row: Row, name: string) {
  const path = hospitalPath(String(row.id));
  return `<span class="hd-marks">${dataKinds.map(([key, glyph, label]) => {
    if (!available(row, key)) return `<span class="hd-missing" title="${label} unavailable" role="img" aria-label="${label} unavailable">–</span>`;
    return `<a class="hd-mark" href="${html(path)}#${anchors[key]}" title="${label}" aria-label="${html(label + " · " + name)}">${iconUse(glyph)}<span>${label}</span></a>`;
  }).join("")}</span>`;
}

// One selection for the screen and the full CSV, including campus display
// names, alias searches and sort order. The public API keeps its cursor pages.
async function selection(db: CommonsDb, params: URLSearchParams, origin: string) {
  const q = (params.get("q") ?? "").trim();
  if (q.length > 160) throw new QueryError("Use up to 160 characters to search for a hospital.");
  const county = params.get("county") ? countyParam(params)! : "";
  const type = params.get("type") ?? "";
  if (type && !(typeChoices as readonly string[]).includes(type)) throw new QueryError("Choose a hospital type from the list.");
  const has = params.get("has") ?? "";
  if (has && !dataKinds.some(([k]) => k === has)) throw new QueryError("Choose a kind of data from the list.");
  const show = params.get("show") ?? "open";
  if (!showChoices.some(([v]) => v === show)) throw new QueryError("Choose which hospitals to show.");
  const sort = params.get("sort") ?? "name";
  if (!sortChoices.some(([v]) => v === sort)) throw new QueryError("Choose a sort order.");

  const data = await hospitalDirectoryData(db, q, origin);
  if (!data) return;
  const open = (r: Row) => r.status === "open" || r.status === "listed" || r.status === "unit";
  const candidates: Row[] = [];
  for (const row of data.rows) {
    if ((show !== "all" && open(row) !== (show === "open")) || (type && row.type !== type)) continue;
    // A campus that files elsewhere still belongs in its own county. Retain
    // the filing hospital's identity rather than inventing a separate CCN.
    if (county && row.county_fips !== county) {
      const site = (row.elsewhere as Row[] | undefined)?.find(e => e.county_fips === county);
      if (!site) continue;
      candidates.push({ ...row, name: site.name, city: site.city, county_fips: county, county: countyNames[county],
        status: "unit", parent_name: row.name, parent: row.id, sites: 1 });
    } else candidates.push(row);
  }
  const list = has ? candidates.filter(r => available(r, has)) : candidates;
  const byName = (a: Row, b: Row) => String(a.name).localeCompare(String(b.name));
  list.sort(sort === "county" ? (a, b) => String(a.county).localeCompare(String(b.county)) || byName(a, b)
    : sort === "stars" ? (a, b) => (Number(b.stars ?? -1) - Number(a.stars ?? -1)) || byName(a, b) : byName);
  return { list, candidates, matched: data.matches, q, county, type, has, show, sort };
}

export async function hospitalDirectoryCsv(db: CommonsDb, params: URLSearchParams, origin: string) {
  const selected = await selection(db, params, origin);
  if (!selected) return new Response("The hospital list is unavailable.", { status: 503 });
  return hospitalCsv(selected.list.map(row => ({ ...row, href: origin + hospitalPath(String(row.id)) })));
}

export async function hospitalDirectoryView(db: CommonsDb, params: URLSearchParams, origin: string) {
  const selected = await selection(db, params, origin);
  if (!selected) return { status: 200, title: "Hospitals", content: `<h1>Hospitals</h1><p>The hospital list is being loaded. Try again shortly.</p>` };
  const { list, candidates, matched, q, county, type, has, show, sort } = selected;
  const cleared = `${base}?view=hospital-index`;
  const url = (changes: Record<string, string>) => {
    const query = new URLSearchParams({ view: "hospital-index" });
    for (const [key, val] of Object.entries({ q, county, type, has, show: show === "open" ? "" : show, sort: sort === "name" ? "" : sort, ...changes })) {
      if (val) query.set(key, val);
    }
    return html(`${base}?${query}`);
  };
  const items = list.map((r) => {
    const name = displayName(String(r.name));
    const match = matched.get(String(r.id));
    const extra = match && match.toLowerCase() !== name.toLowerCase() ? `Matched “${displayName(match)}”` : "";
    const meta = [r.status === "unit" && r.parent_name ? `Campus of ${displayName(String(r.parent_name))}` : typeLabels[String(r.type)] ?? "",
      [r.city, r.county ? r.county + " County" : ""].filter(Boolean).join(", "),
      `CCN\u00a0${r.ccn}`, Number(r.sites) > 1 ? `${r.sites} campuses` : "", stars(r.stars),
      r.status === "closed" ? "Closed" : "", extra].filter(Boolean).map(v => html(String(v))).join(" · ");
    return `<li class="hd-row"><div><a class="hd-name" href="${html(hospitalPath(String(r.id)))}">${html(name)}</a><p class="hd-meta">${meta}</p></div>${marks(r, name)}</li>`;
  }).join("");
  const counties = Object.entries(countyNames).sort((a, b) => a[1].localeCompare(b[1]));
  const campuses = list.filter(r => r.status === "unit").length;
  const noun = show === "open" ? "open hospital" : "record";
  const total = (n: number, text: string, plural = text + "s") => `<strong>${count(n)}</strong> ${n === 1 ? text : plural}`;
  const summary = [list.length !== campuses || !campuses ? total(list.length - campuses, noun) : "",
    campuses ? total(campuses, "campus", "campuses") : ""].filter(Boolean).join(" and ");
  const coverage = dataKinds.map(([key, , label]) => {
    const n = candidates.filter(r => available(r, key)).length;
    const action = has === key ? "Clear data filter" : "Filter by " + label;
    return `<a href="${url({ has: has === key ? "" : key })}"${has === key ? ' aria-current="true"' : ""} aria-label="${label}, ${n} of ${candidates.length}. ${action}" title="${action}"><span>${key === "drug_prices" ? `<span class="hd-long">Drug prices</span><span class="hd-short">Drugs</span>` : label} <b>${n}</b></span><svg viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true"><rect width="${100 * n / Math.max(1, candidates.length)}" height="5"/></svg></a>`;
  }).join("");
  return { status: 200, title: "Hospitals", content: `<div class="hospital-directory">${iconSymbols(dataKinds.map(([, glyph]) => glyph))}
    <h1 class="sr-only">Hospitals</h1>
    <form id="research-form" class="research-search" action="${base}" method="get" role="search">
      <input type="hidden" name="view" value="hospital-index">
      ${searchInput(q, "Find a hospital, campus or CCN", { accessibleLabel: "Hospital, campus, city, CCN or 340B ID", maxLength: 160 })}
    </form>
    <div class="filter-row" id="research-filters"><div class="filter-controls">
      ${select("type", "Hospital type", typeChoices.map((t) => [t, typeLabels[t]!] as const), type, "All types")}
      ${select("county", "County", counties, county, "All counties")}
      ${select("has", "Data", dataKinds.map(([k, , l]) => [k, l] as const), has, "Any data")}
      ${select("show", "Show", showChoices, show)}
      ${select("sort", "Sort by", sortChoices, sort)}
      <div class="hd-actions">
        ${url({}) !== cleared ? `<a class="filter-clear" href="${cleared}">Clear</a>` : ""}
        <a class="hd-csv" href="${url({ format: "csv" })}" download aria-label="Download results as CSV">CSV</a>
      </div>
      <button class="button secondary filter-submit" type="submit" form="research-form">Apply</button>
    </div></div>
    <section class="hd-results" aria-label="Hospitals">
      <div class="hd-head"><h2>${summary}${county ? " in " + html(countyNames[county]!) + " County" : ""}</h2>
        ${candidates.length ? `<div>${has ? `<small class="hd-caption">${candidates.length === 1 ? "Available data" : "Availability across all " + count(candidates.length) + " entries"}</small>` : ""}<div class="hd-coverage">${coverage}</div></div>` : ""}</div>
      ${list.length ? `<ul class="hd-list">${items}</ul>` : `<p>No hospital matches. <a href="${cleared}">Show every open hospital</a>.</p>`}
    </section>
  </div>` };
}

/** CMS names come in capitals; show them in title case, keeping short initialisms. */
export function displayName(name: string) {
  if (name !== name.toUpperCase()) return name;
  const keep = new Set(["VA", "UPMC", "CHOP", "LLC", "INC", "PA", "NJ", "II", "III", "MCES", "ICU", "UPHS", "AI", "DuPont"]);
  const small = new Set(["of", "the", "and", "at", "for", "in", "on"]);
  return name.toLowerCase().split(/(\s+|-|\/)/).map((word, i) => {
    if (keep.has(word.toUpperCase())) return word.toUpperCase();
    if (i > 0 && small.has(word)) return word;
    return word.replace(/^([a-z])/, (c) => c.toUpperCase()).replace(/^(mc)([a-z])/, (_m, a, b) => a[0].toUpperCase() + a[1] + b.toUpperCase())
      .replace(/(['’])s\b/, "$1s");
  }).join("");
}

function tile(label: string, value: string, note: string, href?: string) {
  const body = `<span class="hp-tile-label">${html(label)}</span><span class="hp-tile-value">${value}</span><span class="hp-tile-note">${html(note)}</span>`;
  return href ? `<a class="hp-tile" href="${html(href)}">${body}</a>` : `<div class="hp-tile">${body}</div>`;
}

function section(id: string, glyph: IconName, title: string, body: string) {
  return `<section class="hp-section" id="${id}" aria-labelledby="${id}-h"><h2 id="${id}-h">${icon(glyph)}${html(title)}</h2>${body}</section>`;
}

const links = (pairs: [string, string | null | undefined][]) => {
  const out = pairs.filter(([, href]) => href).map(([label, href]) => `<a href="${html(href!)}">${html(label)}</a>`);
  return out.length ? `<p class="hp-links">${out.join("")}</p>` : "";
};
const none = (text: string) => `<p class="hp-none">${html(text)}</p>`;

// Use a common count scale across the three outcomes, not a score or an
// average of unrelated measures. Incomplete groups have no implied zero.
function qualityComparison(quality: Row) {
  const groups = (quality.groups ?? {}) as Record<string, Row>;
  const fields = ["better", "no_different", "worse"];
  const rows = Object.entries({ mortality: "Mortality", safety: "Safety", readmission: "Readmission" }).flatMap(([key, label]) => {
    const group = groups[key];
    if (!group || typeof group.measures !== "number" || !group.measures) return [];
    const values = fields.map(field => group[field]);
    if (!values.every((v): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0)) return [];
    return [{ label, values }];
  });
  if (!rows.length) return "";
  const high = Math.max(1, ...rows.flatMap(r => r.values));
  return `<table class="hp-quality"><caption>Measures compared with the national average</caption>
    <thead><tr><th scope="col">Topic</th><th scope="col">Better</th><th scope="col">No different</th><th scope="col">Worse</th></tr></thead>
    <tbody>${rows.map(r => `<tr><th scope="row">${r.label}</th>${r.values.map(v => `<td><span>${v}</span><svg viewBox="0 0 100 7" preserveAspectRatio="none" aria-hidden="true"><rect width="${100 * v / high}" height="7"/></svg></td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

/** One page per hospital: summary tiles, then every kind of data on one scrolling page. */
export async function hospitalProfileView(db: CommonsDb, params: URLSearchParams, origin: string) {
  const id = (params.get("id") ?? "").trim();
  if (!id) return hospitalDirectoryView(db, params, origin);
  const read = unifiedReader(db, origin);
  const found = await read(`/hospitals/${encodeURIComponent(id)}`);
  if (found.status === 300) {
    const choices = (found.body.choices as Row[]).filter((c) => c.kind === "hospital");
    if (!choices.length) return { status: 404, title: "Hospital not found", content: `<h1>Hospital not found</h1><p><a href="${base}?view=hospital-index">Search hospitals</a></p>` };
    return { status: 200, title: "Choose a hospital", content: `<h1>Choose a hospital</h1><p>${html(id)} names more than one hospital.</p>
      <ul>${choices.map((c) => `<li><a href="${html(hospitalPath(String(c.id)))}">${html(String(c.id))}</a></li>`).join("")}</ul>` };
  }
  if (found.status === 400) throw new QueryError(String(found.body.message ?? "Invalid hospital identifier."));
  if (found.status === 503) return { status: 503, title: "Hospital unavailable", content: "<h1>Hospital unavailable</h1><p>Hospital records are being loaded. Try again shortly.</p>" };
  if (found.status !== 200) return { status: 404, title: "Hospital not found", content: `<h1>Hospital not found</h1><p>No hospital has this identifier. <a href="${base}?view=hospital-index&amp;q=${encodeURIComponent(id)}">Search hospitals</a>.</p>` };
  const c = found.body;
  const name = displayName(String(c.name));
  // A campus with its own CMS number reports prices, finances and quality under its parent hospital.
  let via: Row | null = null;
  if (c.status === "unit" && c.parent) {
    const parent = await read(`/hospitals/${encodeURIComponent(String(c.parent))}`);
    if (parent.status === 200) via = parent.body;
  }
  const src = via ?? c;
  const q = (src.quality as Row | null) ?? null;
  const p340 = (c.program_340b as Row | null) ?? null;
  const drugs = (src.drug_prices as Row | null) ?? null;
  const files = (src.price_files as Row[]) ?? [];
  const sites = (c.sites as Row[]) ?? [];
  const ids = (c.identifiers as Row) ?? {};
  const l: Row = { ...((src.links as Row) ?? {}), contract_pharmacies: (c.links as Row)?.contract_pharmacies, program_340b: (c.links as Row)?.program_340b };
  const contracts = (p340?.contract_pharmacies as Row | undefined) ?? undefined;
  const status = c.status === "closed" ? `Closed${c.terminated_on ? " " + c.terminated_on : ""}` : c.status === "program" ? "Transplant program" : "";
  const facts = [typeLabels[String(c.type)] ?? "", status, q?.ownership ? String(q.ownership) : "", q?.emergency_services === true || q?.emergency_services === "Yes" ? "Emergency services" : "",
    c.beds ? `${c.beds} beds` : "", `CCN\u00a0${c.ccn}`, ...((ids.ein as string[]) ?? []).map((e) => `EIN ${e.slice(0, 2)}-${e.slice(2)}`)].filter(Boolean);
  const parentName = displayName(String(c.parent_name ?? via?.name ?? String(c.parent ?? "").replace("facility:", "CCN ")));
  const parent = c.parent ? `<p class="hp-parent">Campus of <a href="${html(hospitalPath(String(c.parent)))}">${html(parentName)}</a>${via ? ", which reports its prices, finances and quality" : ""}.</p>`
    : c.successor ? `<p class="hp-parent">CMS lists <a href="${html(hospitalPath(String(c.successor)))}">${html(String(c.successor).replace("facility:", "CCN "))}</a> as its successor.</p>` : "";
  const tiles = [
    q && typeof q.stars === "number" ? tile("Overall rating", `${q.stars} of 5`, "CMS stars", "#quality") : q ? tile("Overall rating", "Not rated", "by CMS", "#quality") : "",
    files.length && drugs?.drugs != null ? tile("Drug prices", count(Number(drugs.drugs)), "Part B drugs", "#drugs") : files.length ? tile("Price files", count(files.length), "standard charges", "#prices") : "",
    contracts?.active != null && p340?.status !== "none" ? tile("340B pharmacies", count(Number(contracts.active)), "active contracts", "#program-340b") : "",
    typeof p340?.dsh_pct === "number" ? tile("DSH percentage", `${p340.dsh_pct.toFixed(2)}%`, p340.dsh_period_end ? "Period ending " + p340.dsh_period_end : "Disproportionate share", "#program-340b") : "",
  ].filter(Boolean).join("");

  const recordCounts = ((c.records as Row)?.by_track as Record<string, number>) ?? {};
  const tracks = Object.entries(recordCounts).sort((a, b) => b[1] - a[1]);
  const recordsPath = (id: unknown, track: string) => `${base}?view=records&subject_id=${encodeURIComponent(String(id))}&track=${encodeURIComponent(track)}`;
  const qualityTracks = Object.entries(((src.records as Row)?.by_track as Record<string, number>) ?? {})
    .filter(([key]) => key.startsWith("hospital-quality") || key === "health-measures");

  // Keep file comparisons on their own release. The hospital card and the
  // drug aggregates can be refreshed independently, even within one day.
  const prices = section("prices", "hospital-prices", "Prices and drugs", files.length ? `
    <ul class="hp-files" id="drugs">${files.map(f => {
      const file = encodeURIComponent(String(f.id));
      const hasDrugPrices = f.drug_prices_href || (l.drug_prices as string[] | undefined)?.some(url => url.endsWith("?file=" + file));
      return `<li><a href="${base}?view=prices&amp;file=${file}">${html(displayName(String(f.name)))}</a><small>${html(String(f.updated ?? ""))}</small>
        ${hasDrugPrices ? links([["Drug prices vs. Medicare", `${base}?view=drug-prices&file=${file}`],
          ["Estimated cost", `${base}?view=drug-prices&file=${file}&amounts=cost`]]) : ""}</li>`;
    }).join("")}</ul>` : none("No indexed standard-charge file yet."));
  const registered = p340 && p340.status !== "none";
  const program = section("program-340b", "hospital-340b", "340B drug pricing", registered ? `
    <p>${html([({ participating: "Participating", ended: "Registration ended", future: "Registration pending" } as Record<string,string>)[String(p340.status)] ?? String(p340.status),
      ...(p340.registrations as Row[] ?? []).map(r => r.id_340b), p340.as_of ? "as of " + p340.as_of : ""].filter(Boolean).join(" · "))}</p>
    ${links([["Contract pharmacies", `${base}?view=340b&subject=${encodeURIComponent(String(p340.entity_id ?? c.id))}#network`],
      ["DSH comparison", typeof p340.dsh_pct === "number" ? `${base}?view=340b#dsh` : null]])}
    ${Array.isArray(p340.audits) && p340.audits.length ? `<details><summary>HRSA audits (${p340.audits.length})</summary><ul>${(p340.audits as Row[]).map(audit =>
      `<li>${audit.record_id ? `<a href="${base}?view=records&amp;id=${encodeURIComponent(String(audit.record_id))}">FY ${html(String(audit.fiscal_year))}</a>` : html(String(audit.fiscal_year))} · ${html((audit.findings as string[] ?? []).join(", ") || "No findings listed")}</li>`).join("")}</ul></details>` : ""}`
    : none("No 340B registration in the HRSA records."));
  const finances = section("finances", "hospital-finances", "Finances", l.finances && src.county_fips ?
    links([["Compare cost reports", `${base}?view=finances&cms_county=${src.county_fips}#facilities`], ["Cost reports (CSV)", relative(l.finances, origin) + "&format=csv"],
      ["Financial filings", recordCounts["healthcare-finance"] ? recordsPath(c.id, "healthcare-finance") : null]])
    : none(c.type === "veterans" ? "VA hospitals file no Medicare cost report." : "No Medicare cost report in our data."));
  const quality = section("quality", "hospital-quality", "Quality and safety", q ? `
    ${qualityComparison(q)}
    <p class="hp-aka">CMS Care Compare${q.release ? " · " + html(String(q.release)) : ""}${q.birthing_friendly ? " · Birthing-friendly designation" : ""}</p>
    ${links([...qualityTracks.map(([track, n]): [string, string] => [`${recordTrackLabel(track)} (${count(n)})`, recordsPath(src.id, track)]),
      ["Infection comparisons", src.county_fips ? `${base}?view=infections&county=${src.county_fips}` : null]])}`
    : none(c.type === "psychiatric" ? "No CMS psychiatric quality measures available here." : "No CMS Care Compare data here."));
  const knownNames = new Set([name, ...sites.map(s => displayName(String(s.name)))]);
  const aliases = [...new Set(((c.names as string[]) ?? []).map(displayName))].filter(n => !knownNames.has(n));
  const history = section("history", "hospital-history", "History and campuses", sites.length ? `
    <ul class="hp-sites">${sites.map(s => `<li><a href="${base}?view=history&amp;site=${encodeURIComponent(String(s.site_id))}">${html(displayName(String(s.name)))}</a></li>`).join("")}</ul>
    ${aliases.length ? `<details><summary>Other names (${aliases.length})</summary><ul>${aliases.map(n => `<li>${html(n)}</li>`).join("")}</ul></details>` : ""}`
    : none("No state licence history linked."));
  const sources = section("sources", "source", "Source records", `
    ${tracks.length ? `<ul class="hp-tracks">${tracks.map(([track, n]) => `<li><a href="${html(recordsPath(c.id, track))}">${html(recordTrackLabel(track))}</a><span>${count(n)}</span></li>`).join("")}</ul>` : ""}
    ${links([["Profile JSON", `${api}/hospitals/${encodeURIComponent(String(c.id))}`],
      ["340B JSON", registered ? relative(l.program_340b, origin) : null], ["Pharmacies JSON", registered ? relative(l.contract_pharmacies, origin) : null],
      ...files.map((f, i): [string,string] => [`Price file${files.length > 1 ? " " + (i + 1) : ""} JSON`, `${api}/hospital-prices?file=${encodeURIComponent(String(f.id))}`])])}`);

  return { status: 200, title: name, content: `<div class="hospital-profile">
    <p class="hp-crumbs"><a href="${base}?view=hospital-index">Hospitals</a> › <a href="${base}?view=hospital-index&amp;county=${html(String(c.county_fips))}">${html(String(c.county))} County</a></p>
    <h1>${html(name)}</h1>
    <p class="hp-facts">${facts.map(f => html(f)).join(" · ")}</p>${parent}
    ${tiles ? `<div class="hp-tiles">${tiles}</div>` : ""}
    <div class="hp-body"><div>${quality}${prices}${finances}</div><div>${program}${history}${sources}</div></div>
  </div>` };
}


/** Comparisons across hospitals, which used to be separate tabs. */
export function hospitalCompareView(params: URLSearchParams) {
  const county = countyParam(params) ?? "";
  const c = (key: string) => county ? `&${key}=${county}` : "";
  const items: [IconName, string, string, string][] = [
    ["hospital-finances", "Finances", `${base}?view=finances${c("cms_county")}`, "Revenue, margins and tax filings"],
    ["hospital-quality", "Overall star ratings", `${base}?view=hospitals&source=${encodeURIComponent("hospital-quality:cms-hospital-overall-stars-2026-11")}${c("county")}`, "CMS Care Compare, November 2026"],
    ["disease-research", "Infections", `${base}?view=infections${c("county")}`, "Hospital rates vs. national benchmarks"],
    ["clinical-care", "Readmissions", `${base}?view=measures&dataset=${encodeURIComponent("regional:cms-hospital-readmissions-2026-11")}`, "30-day readmissions by condition"],
    ["dataset", "Reporting by topic", `${base}?view=hospitals${c("county")}`, "Staffing, ownership and inspections"],
    ["hospital-history", "History", `${base}?view=history${c("county")}`, "Openings, closures, mergers and name changes"],
    ["regional", "Coverage", `${base}?view=hospital-coverage${c("county")}`, "Available data by site"],
    ["institution", "Licensed sites", `${base}?view=hospital-sites${c("county")}`, "State rosters for inpatient and outpatient care"],
  ];
  return { status: 200, title: "Compare hospitals", content: `<div class="hospital-compare">
    <h1>Compare hospitals</h1>
    <ul class="hc-list">${items.map(([glyph, label, href, note]) => `<li><a href="${html(href)}">${icon(glyph)}<span><strong>${html(label)}</strong><small>${html(note)}</small></span></a></li>`).join("")}</ul>
  </div>` };
}
