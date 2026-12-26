import { icon, iconSymbols, iconUse, type IconName } from "../ingest/public-directory-icons";
import { count, dateText, externalLink, html, searchInput } from "../ingest/public-directory-ui";
import { recordTrackLabel } from "./commons-records-view";
import type { CommonsDb } from "./commons";
import { countyFull, countyFullByName, countyNames, QueryError } from "./commons-query";
import { hospitalDefinitions } from "./commons-hospital-nav";
import { hospitalClosedLabel } from "./hospital-names";
import { campusScope, countyParam, hospitalCsv, hospitalDirectoryData, unifiedReader } from "./commons-unified";
import { comparisonBar, hospitalReadmissions, readmissionComparison } from "./commons-hospital-comparison";
import { drawingsRoute, filerName } from "./commons-drawings";
import hospitalLinks from "../../graphics/hospital-links.json" with { type: "json" };
import returnStatus from "../../scripts/regional-data/irs-990/hospital-return-status.json" with { type: "json" };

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
const isComparing = (params: URLSearchParams) => params.has("hospital_a") || params.has("hospital_b");
const reportingHospital = (row: Row) => (row.status === "open" || row.status === "listed") && !row.parent &&
  typeof row.county_fips === "string" && Object.hasOwn(countyNames, row.county_fips) &&
  typeof row.ccn === "string" && /^[0-9A-Z]{6}$/.test(row.ccn) && row.id === "facility:" + row.ccn;

// Profiles use one reporting number. Pair links carry both selections or stay
// hidden, so a missing result never silently substitutes a different hospital.
function hospitalGraphics(first: Row, second?: Row) {
  if (!reportingHospital(first) || (second && !reportingHospital(second))) return "";
  const choices = [
    ["emergency-visits", "Emergency visit times", "against"],
    ["patient-surveys", "Patient surveys", "other"],
  ] as const;
  const items = choices.flatMap(([slug, label, compare]) => {
    const eligible = hospitalLinks[slug];
    if (!eligible.includes(String(first.id)) || (second && !eligible.includes(String(second.id)))) return [];
    const params = new URLSearchParams({ hospital: String(first.id) });
    if (second) params.set(compare, String(second.id));
    return [`<a href="${base}/graphics/${slug}?${html(params.toString())}">${label}</a>`];
  });
  return items.length ? `<p class="hc-context">Compare 2025 results · ${items.join(" · ")}</p>` : "";
}

function hospitalRatings(cards: [Row, Row]) {
  const quality = cards.map(card => card.quality as Row | null | undefined);
  const dates = quality.map(row => typeof row?.release === "string" ? dateText(row.release) : "");
  const ratings = quality.map(row => typeof row?.stars === "number" && Number.isInteger(row.stars) && row.stars >= 1 && row.stars <= 5 ? row.stars : undefined);
  const sameRelease = !!dates[0] && quality[0]?.release === quality[1]?.release;
  const sameType = typeof quality[0]?.hospital_type === "string" && !!quality[0].hospital_type && quality[0].hospital_type === quality[1]?.hospital_type;
  const comparable = sameRelease && sameType && ratings.every(n => n !== undefined);
  return `<section aria-labelledby="hc-ratings-h">
    <h3 id="hc-ratings-h">Overall hospital rating</h3>
    <p class="hc-context"><a href="https://data.cms.gov/provider-data/dataset/xubh-q36u">CMS Care Compare</a>${sameRelease ? " · Released " + html(dates[0]!) : ""}.
      ${comparable ? "Both ratings use the same release and a five-star scale."
        : "A chart requires published ratings from the same release for the same hospital type."}</p>
    <div class="hc-pair">${cards.map((card, i) => `<div class="hc-rating">
      <span>${html(displayName(String(card.name)))}</span>
      ${ratings[i] === undefined ? '<p class="hc-absence">No CMS rating reported</p>'
        : `<p class="hc-number">${ratings[i]} <span>of 5 stars</span></p>${comparable ? comparisonBar(ratings[i], 5) : ""}`}
      ${!sameRelease && dates[i] ? `<span class="hc-period">Released ${html(dates[i]!)}</span>` : ""}</div>`).join("")}</div>
  </section>`;
}

/** A hospital that took part in 340B before, with what shows it, when the current register no longer lists it. */
function earlierProgram(p340: Row, pageName: string) {
  const prior = p340.prior_participation as Row;
  // A Medicare number can pass between campuses. Say when the source named another hospital under it.
  const words = (name: string) => name.toLowerCase().match(/[a-z]+/g) ?? [];
  const here = new Set([...words(pageName), ..."a at campus center health hospital hospitals inc medical memorial of system the".split(" ")]);
  const reported = String(prior.name ?? "");
  const other = words(reported).some((w) => !here.has(w)) ? displayName(reported) : "";
  const evidence = ((prior.evidence as Row[]) ?? []).map((e) => {
    const what = typeof e.amount_usd === "number"
      ? `${e.kind}, $${e.amount_usd.toLocaleString("en-US", { minimumFractionDigits: 2 })}, ${e.years}`
      : `${e.kind}, fiscal year ${e.audit_fiscal_year}, ${e.id_340b}`;
    return `<li>${externalLink(String(e.source_url), what) || html(what)}</li>`;
  }).join("");
  return `<p>${html(String(prior.status_label))}</p>${other ? `<p>Reported under this Medicare number as ${html(other)}</p>` : ""}${evidence ? `<ul>${evidence}</ul>` : ""}`;
}

function hospitalComparisonSources(card: Row) {
  const quality = card.quality as Row | undefined;
  const files = (card.price_files as Row[] | undefined) ?? [];
  const program = card.program_340b as Row | undefined;
  const id = String(card.id);
  const path = hospitalPath(id);
  return `<div class="hc-source-column">
    <h4>${html(displayName(String(card.name)))}</h4>
    ${links([["Quality and safety", quality ? path + "#quality" : null],
      ["Cost reports", (card.links as Row | undefined)?.finances ? path + "#finances" : null],
      ["340B records", program && program.status !== "none" ? path + "#program-340b" : null],
      ["Hospital profile", path]])}
    ${files.length ? `<ul class="hc-files">${files.map(file => {
      const key = encodeURIComponent(String(file.id));
      const date = typeof file.updated === "string" ? dateText(file.updated) : "";
      const name = displayName(String(file.name));
      const publisher = typeof file.publisher_name === "string" ? displayName(file.publisher_name) : "";
      const provenance = [publisher !== name ? publisher : "", date && "File updated " + date].filter(Boolean).join(" · ");
      return `<li><strong>${html(name)}</strong>${provenance ? `<span>${html(provenance)}</span>` : ""}
        ${links([["Price file", `${base}?view=prices&file=${key}`],
          ["Drug prices", file.drug_prices_href ? `${base}?view=drug-prices&file=${key}` : null]])}</li>`;
    }).join("")}</ul>` : `<p class="hc-context">No indexed hospital price file.</p>`}
  </div>`;
}

async function comparisonPanel(db: CommonsDb, params: URLSearchParams, origin: string, roster: Row[], filters: URLSearchParams) {
  const path = html(`${base}?${filters}`);
  const options = roster.filter(reportingHospital)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "en", { sensitivity: "base" }) || String(a.ccn).localeCompare(String(b.ccn)));
  const fields = ["hospital_a", "hospital_b"] as const;
  const selected = fields.map(key => options.find(row => row.id === params.get(key)));
  const unknown = fields.some((key, i) => params.get(key) && !selected[i]);
  let results = "";
  if (unknown) {
    results = `<p class="hc-feedback" role="status">Choose an open reporting hospital in the Delaware Valley for each slot.</p>`;
  } else if (selected[0] && selected[1]) {
    if (selected[0].id === selected[1].id) {
      results = `<p class="hc-feedback" role="status">Choose two different reporting hospitals.</p>`;
    } else {
      const ids: [string, string] = [String(selected[0].id), String(selected[1].id)];
      const read = unifiedReader(db, origin);
      const [left, right, readings] = await Promise.all([
        read("/hospitals/" + encodeURIComponent(ids[0])),
        read("/hospitals/" + encodeURIComponent(ids[1])),
        hospitalReadmissions(db, ids, params.get("edition"), params.get("revision")).catch(() => undefined),
      ]);
      const cards: [Row, Row] = [left.body, right.body];
      if (left.status !== 200 || right.status !== 200 || cards.some((card, i) => card.id !== ids[i] || !reportingHospital(card))) {
        results = `<p class="hc-feedback" role="status">These hospital records could not be compared. Refresh or choose a different pair.</p>`;
      } else {
        const hospitals = cards.map(card => ({ id: String(card.id), name: displayName(String(card.name)) })) as [{ id: string; name: string }, { id: string; name: string }];
        results = `<div class="hc-results">
          <div class="hc-pair hc-hospitals">${cards.map((card, i) => `<div>
            <a href="${html(hospitalPath(hospitals[i]!.id))}">${html(hospitals[i]!.name)}</a>
            <p>${[card.county ? countyFullByName(String(card.county)) : "", typeLabels[String(card.type)], "CCN " + card.ccn].filter(Boolean).map(x => html(String(x))).join(" · ")}</p>
          </div>`).join("")}</div>
          ${hospitalGraphics(...cards)}
          ${hospitalRatings(cards)}
          ${readings ? readmissionComparison(readings, hospitals, filters) : '<p class="hc-feedback" role="status">CMS readmission records could not be loaded. Try again shortly.</p>'}
          <section aria-labelledby="hc-source-h"><h3 id="hc-source-h">Hospital filings and records</h3>
          <p class="hc-context">Price and drug links open each publisher’s file. A reporting hospital can have more than one campus or file.</p>
          <div class="hc-pair hc-sources">${cards.map(hospitalComparisonSources).join("")}</div></section>
        </div>`;
      }
    }
  }
  return `<section class="hc-panel" id="compare-hospitals" aria-labelledby="hc-h">
    <h2 id="hc-h">Compare two hospitals</h2>
    <p class="hc-context">Choose two reporting hospitals to compare CMS quality measures and find their price and drug files. Campuses that report together share a hospital entry.</p>
    ${options.length >= 2 ? `<form class="hc-form" method="get" action="${base}#compare-hospitals">
      ${[...filters].map(([name, value]) => `<input type="hidden" name="${html(name)}" value="${html(value)}">`).join("")}
      ${fields.map((key, i) => `<label><span>Hospital ${i + 1}</span><select name="${key}" required>
        <option value="">Choose a hospital</option>${options.map(row => `<option value="${html(String(row.id))}"${row === selected[i] ? " selected" : ""}>
          ${html(displayName(String(row.name)) + " · " + row.county)}</option>`).join("")}
      </select></label>`).join("")}
      <button class="button primary" type="submit">Compare</button>
      ${isComparing(params) ? `<a href="${path}#compare-hospitals">Clear pair</a>` : ""}
    </form>` : filters.get("view") === "hospital-index"
      ? `<p class="hc-feedback"><a href="${base}?view=compare#compare-hospitals">Choose from every open reporting hospital</a>.</p>`
      : `<p class="hc-feedback" role="status">The list of open reporting hospitals is unavailable.</p>`}
    ${results}
  </section>`;
}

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
  const unitSites = new Set(data.rows.filter(r => r.status === "unit" && r.county_fips === county && (!type || r.type === type))
    .flatMap(r => ((r.campuses as Row[]) ?? []).map(s => s.site_id)));
  for (const row of data.rows) {
    if ((show !== "all" && open(row) !== (show === "open")) || (type && row.type !== type)) continue;
    // A campus that files elsewhere still belongs in its own county. Retain
    // the filing hospital's identity rather than inventing a separate CCN.
    if (county && row.county_fips !== county) {
      for (const site of (row.elsewhere as Row[]) ?? []) {
        // Prefer an existing unit entry for the same address. Price evidence alone
        // does not transfer the reporting hospital's CCN, stars or financial data.
        if (site.county_fips !== county || unitSites.has(site.site_id)) continue;
        const priceOnly = site.relationship === "shared-price-file";
        candidates.push({ ...row, name: site.name, city: site.city, county_fips: county, county: countyNames[county],
          status: "unit", parent_name: row.name, parent: row.id, sites: 1, site_id: site.site_id, stars: null,
          campuses: site.site_id ? [site] : [], relationship: site.relationship,
          ...(priceOnly ? { ccn: null, parent: null, parent_name: null, has_340b: null,
            data: { prices: available(row, "prices"), drug_prices: available(row, "drug_prices") } } : {}) });
      }
    } else candidates.push(row);
  }
  const list = has ? candidates.filter(r => available(r, has)) : candidates;
  const byName = (a: Row, b: Row) => String(a.name).localeCompare(String(b.name));
  list.sort(sort === "county" ? (a, b) => String(a.county).localeCompare(String(b.county)) || byName(a, b)
    : sort === "stars" ? (a, b) => (Number(b.stars ?? -1) - Number(a.stars ?? -1)) || byName(a, b) : byName);
  return { list, candidates, roster: data.rows, matched: data.matches, q, county, type, has, show, sort };
}

export async function hospitalDirectoryCsv(db: CommonsDb, params: URLSearchParams, origin: string) {
  const selected = await selection(db, params, origin);
  if (!selected) return new Response("The hospital list is unavailable.", { status: 503 });
  return hospitalCsv(selected.list.map(row => ({ ...row, href: origin + hospitalPath(String(row.id)) })));
}

export async function hospitalDirectoryView(db: CommonsDb, params: URLSearchParams, origin: string) {
  const selected = await selection(db, params, origin);
  if (!selected) return { status: 200, title: "Hospitals", content: `<h1>Hospitals</h1><p>The hospital list is being loaded. Try again shortly.</p>` };
  const { list, candidates, roster, matched, q, county, type, has, show, sort } = selected;
  const cleared = `${base}?view=hospital-index`;
  const filterValues = { q, county, type, has, show: show === "open" ? "" : show, sort: sort === "name" ? "" : sort };
  const filters = new URLSearchParams({ view: "hospital-index" });
  for (const [key, value] of Object.entries(filterValues)) if (value) filters.set(key, value);
  const picked = { hospital_a: params.get("hospital_a") ?? "", hospital_b: params.get("hospital_b") ?? "" };
  const selectedFields = Object.entries(picked).filter(([, value]) => /^facility:[0-9A-Z]{6}$/.test(value));
  const clearFilters = new URLSearchParams([["view", "hospital-index"], ...selectedFields]);
  const url = (changes: Record<string, string>) => {
    const query = new URLSearchParams(filters);
    for (const [key, value] of selectedFields) query.set(key, value);
    for (const [key, value] of Object.entries(changes)) if (value) query.set(key, value); else query.delete(key);
    return html(`${base}?${query}`);
  };
  const comparisonRoster = q && isComparing(params) ? (await hospitalDirectoryData(db, "", origin))?.rows ?? [] : roster;
  const comparison = await comparisonPanel(db, params, origin, comparisonRoster, filters);
  const items = list.map((r) => {
    const name = displayName(String(r.name));
    const match = matched.get(String(r.id));
    const extra = match && match.toLowerCase() !== name.toLowerCase() ? `Matched “${displayName(match)}”` : "";
    const campuses = (r.campuses as Row[]) ?? [];
    const priceOnly = r.relationship === "shared-price-file";
    const scope = priceOnly ? ""
      : campuses.length > 1 ? `${campuses.length} inpatient campuses` : "";
    const checklists = campuses.length && (q || priceOnly || campuses.length > 1)
      ? `<details class="hd-meta"><summary>Campus checklists</summary><ul>${campuses.map(site =>
        `<li><a href="${base}?view=hospital-coverage&amp;site=${encodeURIComponent(String(site.site_id))}">${html(displayName(String(site.name)))}</a>${site.relationship === "shared-price-file" ? " · shared price file" : ""}</li>`).join("")}</ul></details>` : "";
    const meta = [priceOnly ? "" : r.status === "unit" && r.parent_name ? `Campus of ${displayName(String(r.parent_name))}` : !r.ccn && r.type === "other" ? "" : typeLabels[String(r.type)] ?? "",
      [r.city, r.county && (!county || r.status === "unit") ? countyFullByName(String(r.county)) : ""].filter(Boolean).join(", "),
      priceOnly ? "" : r.ccn ? q && `CCN\u00a0${r.ccn}` : "No Medicare number", scope, stars(r.stars),
      r.status === "closed" ? hospitalClosedLabel(r.ccn) ?? "Closed" : "", extra].filter(Boolean).map(v => html(String(v))).join(" · ");
    const compare = reportingHospital(r)
      ? `<a class="hd-compare" href="${url({ hospital_a: String(r.id), hospital_b: "" })}#compare-hospitals" aria-label="${html("Compare " + name)}">Compare</a>` : "";
    return `<li class="hd-row"><div><a class="hd-name" href="${html(hospitalPath(String(r.id)))}">${html(name)}</a><p class="hd-meta">${meta}</p>${r.reporting_note ? `<p class="hd-meta">${html(String(r.reporting_note))}</p>` : ""}${compare}${checklists}</div>${marks(r, name)}</li>`;
  }).join("");
  const counties = Object.entries(countyNames).sort((a, b) => a[1].localeCompare(b[1]));
  const campuses = list.filter(r => r.status === "unit").length;
  const withoutNumber = list.filter(r => r.status !== "unit" && !r.ccn).length;
  const byNumber = list.length - campuses - withoutNumber;
  const noun = show === "open" ? "open hospital" : "record";
  const total = (n: number, text: string, plural = text + "s") => `<strong>${count(n)}</strong> ${n === 1 ? text : plural}`;
  // Name the unit of each count: a hospital is one Medicare number, a campus one address.
  const summary = [byNumber || !(campuses || withoutNumber) ? total(byNumber, noun) + " by Medicare number" : "",
    campuses ? total(campuses, "campus", "campuses") + " by address" : "",
    withoutNumber ? total(withoutNumber, "hospital", "hospitals") + " with no Medicare number" : ""].filter(Boolean).join(", ").replace(/, (?!.*, )/, " and ");
  const coverage = dataKinds.map(([key, , label]) => {
    const n = candidates.filter(r => available(r, key)).length;
    const action = has === key ? "Clear data filter" : "Filter by " + label;
    return `<a href="${url({ has: has === key ? "" : key })}"${has === key ? ' aria-current="true"' : ""} aria-label="${label}, ${n} of ${candidates.length}. ${action}" title="${action}"><span>${key === "drug_prices" ? `<span class="hd-long">Drug prices</span><span class="hd-short">Drugs</span>` : label} <b>${n}</b></span><svg viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true"><rect width="${100 * n / Math.max(1, candidates.length)}" height="5"/></svg></a>`;
  }).join("");
  return { status: 200, title: "Hospitals", content: `<div class="hospital-directory">${iconSymbols(dataKinds.map(([, glyph]) => glyph))}
    <h1 class="sr-only">Hospitals</h1>
    <form id="research-form" class="research-search" action="${base}" method="get" role="search">
      <input type="hidden" name="view" value="hospital-index">
      ${selectedFields.map(([key, value]) => `<input type="hidden" name="${key}" value="${html(value)}">`).join("")}
      ${searchInput(q, "Find a hospital, campus or CCN", { accessibleLabel: "Hospital, campus, city, CCN or 340B ID", maxLength: 160 })}
    </form>
    <div class="filter-row" id="research-filters"><div class="filter-controls">
      ${select("type", "Hospital type", typeChoices.map((t) => [t, typeLabels[t]!] as const), type, "All types")}
      ${select("county", "County", counties, county, "All counties")}
      ${select("has", "Data", dataKinds.map(([k, , l]) => [k, l] as const), has, "Any data")}
      ${select("show", "Show", showChoices, show)}
      ${select("sort", "Sort by", sortChoices, sort)}
      <div class="hd-actions">
        ${filters.size > 1 ? `<a class="filter-clear" href="${html(`${base}?${clearFilters}`)}">Clear</a>` : ""}
        <a class="hd-csv" href="${url({ format: "csv", hospital_a: "", hospital_b: "" })}" download aria-label="Download results as CSV">CSV</a>
      </div>
      <button class="button secondary filter-submit" type="submit" form="research-form">Apply</button>
    </div></div>
    ${comparison}
    <section class="hd-results" aria-label="Hospitals">
      <div class="hd-head"><h2>${summary}${county ? " in " + html(countyFull(county)) : ""}</h2>
        ${candidates.length ? `<div>${has ? `<small class="hd-caption">${candidates.length === 1 ? "Available data" : "Availability across all " + count(candidates.length) + " entries"}</small>` : ""}<div class="hd-coverage">${coverage}</div></div>` : ""}</div>
      ${list.length ? `<ul class="hd-list">${items}</ul>` : `<p>No hospital matches. <a href="${cleared}">Show every open hospital</a>.</p>`}
    </section>
    ${hospitalDefinitions()}
  </div>` };
}

/** CMS names come in capitals; show them in title case, keeping short initialisms. */
export function displayName(name: string): string {
  const trailing = /^(.*?),\s*the$/i.exec(name);  // state lists file "Hospital of X, The"
  if (trailing) return "The " + displayName(trailing[1]!);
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

function tile(label: string, value: string, href: string) {
  const body = `<span class="hp-tile-label">${html(label)}</span><span class="hp-tile-value">${html(value)}</span>`;
  return `<a class="hp-tile" href="${html(href)}">${body}</a>`;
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
function qualityComparison(quality: Row, scope = "") {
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
  return `<table class="hp-quality"><caption>Measures compared with the national average${scope ? " · " + html(scope) : ""}</caption>
    <thead><tr><th scope="col">Topic</th><th scope="col">Better</th><th scope="col">No different</th><th scope="col">Worse</th></tr></thead>
    <tbody>${rows.map(r => `<tr><th scope="row">${r.label}</th>${r.values.map(v => `<td><span>${v}</span><svg viewBox="0 0 100 7" preserveAspectRatio="none" aria-hidden="true"><rect width="${100 * v / high}" height="7"/></svg></td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "Jul 2022 – Jun 2025" from two ISO dates; one month when both fall in it. */
function monthsCovered(start: unknown, end: unknown) {
  const month = (v: unknown) => { const m = /^(\d{4})-(\d{2})/.exec(String(v ?? "")); return m ? `${monthNames[Number(m[2]) - 1]} ${m[1]}` : ""; };
  const a = month(start), b = month(end);
  return a && b ? (a === b ? a : `${a} – ${b}`) : "";
}
const shortMonth = (v: unknown) => { const m = /^(\d{4})-(\d{2})/.exec(String(v ?? "")); return m ? `${monthNames[Number(m[2]) - 1]} ${m[1]}` : ""; };
/** "November 2026" from a release date. */
const releaseMonth = (v: unknown) => { const m = /^(\d{4})-(\d{2})/.exec(String(v ?? "")); return m ? `${longMonths[Number(m[2]) - 1]} ${m[1]}` : ""; };
const num = (n: unknown) => typeof n === "number" ? n.toLocaleString("en-US") : "";
/** Names that differ only in case, punctuation, "Inc." or "The" are one name. */
const sameName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(w => w && w !== "the" && w !== "inc").join(" ");

/** Bed counts side by side, each with its source and meaning, and the reason for any gap over 50 beds. */
function bedTable(beds: Row | null | undefined) {
  if (!beds) return "";
  const rows: string[][] = [];
  const certified = beds.certified as Row | null, licensed = beds.licensed as Row | null, report = beds.cost_report as Row | null, gap = beds.gap as Row | null;
  if (certified?.count != null) rows.push(["Certified", `${num(certified.count)} certified`, `Medicare (${certified.source}, ${certified.as_of})`, String(certified.meaning)]);
  if (licensed) rows.push(["Licensed", `${num(licensed.count)} licensed` + (typeof licensed.staffed === "number" ? `, ${num(licensed.staffed)} staffed` : ""),
    `${licensed.source}${licensed.sites && Number(licensed.sites) > 1 ? `, ${licensed.sites} sites` : ""}`, String(licensed.meaning)]);
  if (report) rows.push(["Cost report", `${num(report.hospital)} in the hospital` + (report.with_units != null && report.with_units !== report.hospital ? `, ${num(report.with_units)} with units` : ""),
    `Medicare cost report, year ending ${dateText(String(report.period_end))}`, "Beds at the end of the report year; units with their own numbers are added in the second figure."]);
  if (!rows.length) return "";
  return `<table class="hp-quality hp-beds"><caption>Each count and what it covers</caption>
    <thead><tr><th scope="col">Count</th><th scope="col">Beds</th><th scope="col">Source</th><th scope="col">What it counts</th></tr></thead>
    <tbody>${rows.map(r => `<tr><th scope="row">${html(r[0]!)}</th><td>${html(r[1]!)}</td><td>${html(r[2]!)}</td><td>${html(r[3]!)}</td></tr>`).join("")}</tbody></table>
    ${gap ? `<p>${html(String(gap.reason))}</p>` : ""}`;
}

// Who each family of measures counts, from CMS's data dictionary and, for excess readmissions, its payment program,
// which counts Medicare discharges. Families that mix groups say so.
const countedPatients: Record<string, string> = {
  "Deaths and complications": "Medicare patients", "Excess readmissions": "Medicare patients",
  "Unplanned hospital visits": "Medicare patients after a hospital stay; outpatients after a procedure or chemotherapy",
  "Hospital infections": "All patients in the units CMS counts", "Patient experience survey": "Adult inpatients surveyed after discharge",
  "Timely and effective care": "Medicare and other patients",
};
/** The quality figures with their months: the star rating release, then each family of measures. */
function qualityPeriods(q: Row, closed: string | null) {
  const periods = (q.periods as Row[] | undefined) ?? [];
  const release = releaseMonth(q.release);
  const rows: string[][] = [];
  if (typeof q.stars === "number") rows.push(["Overall star rating", `${q.stars} of 5`, release ? `Released ${shortMonth(q.release)}, several periods` : "Several periods", ""]);
  for (const p of periods) rows.push([String(p.label), `${num(p.measures)} ${Number(p.measures) === 1 ? "measure" : "measures"}`, monthsCovered(p.start, p.end), countedPatients[String(p.label)] ?? ""]);
  if (!rows.length) return "";
  return `<table class="hp-quality hp-periods"><caption>Months covered by each figure${closed ? ` · last results before this hospital closed` : ""}</caption>
    <thead><tr><th scope="col">Figure</th><th scope="col">Reported</th><th scope="col">Months covered</th><th scope="col">Who is counted</th></tr></thead>
    <tbody>${rows.map(r => `<tr><th scope="row">${html(r[0]!)}</th><td>${html(r[1]!)}</td><td>${html(r[2]!)}</td><td>${html(r[3]!)}</td></tr>`).join("")}</tbody></table>`;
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
  // A campus with its own number shows no rating of its own: Medicare reports quality for the parent's whole number.
  const own = via ? null : q;
  const covers = (src.covers as Row | null) ?? null;
  const linked = (covers?.campuses as Row[] | undefined) ?? [];
  const priceOnly = linked.some(x => x.relationship === "shared-price-file");
  const campuses = linked.filter(x => x.kind === "campus" && x.relationship !== "shared-price-file");
  const campusLabel = (n: unknown) => sameName(String(n)) === sameName(name) ? name : displayName(String(n));
  const coverNames = campuses.map(x => campusLabel(x.name)).join("; ");
  const noNumber = !c.ccn;
  const status = hospitalClosedLabel(c.ccn) ?? (c.status === "closed" ? `Closed${c.terminated_on ? " " + c.terminated_on : ""}` : c.status === "program" ? "Transplant program" : "");
  const checked = (own?.ownership_checked as Row | undefined) ?? undefined;
  const licensedBeds = (c.bed_counts as Row | null | undefined)?.licensed as Row | null | undefined;
  const facts = [noNumber && c.type_label ? String(c.type_label) : typeLabels[String(c.type)] ?? "", noNumber ? "No Medicare number" : "", status,
    c.beds ? `${num(c.beds)} certified beds` : noNumber && licensedBeds ? `${num(licensedBeds.count)} licensed beds` : "",
    checked && checked.status !== "unresolved" ? String(checked.value) : "",
    own?.emergency_services === true || own?.emergency_services === "Yes" ? "Emergency services" : ""].filter(Boolean);
  const stateId = typeof ids.state_facility_id === "string" ? `State facility number ${ids.state_facility_id}` : "";
  const identifiers = [noNumber ? "" : `CCN\u00a0${c.ccn}`, stateId, ...((ids.ein as string[]) ?? []).map((e) => `EIN ${e.slice(0, 2)}-${e.slice(2)}`)].filter(Boolean);
  const parentName = displayName(String(c.parent_name ?? via?.name ?? String(c.parent ?? "").replace("facility:", "CCN ")));
  const parent = c.parent ? `<p class="hp-parent">Campus of <a href="${html(hospitalPath(String(c.parent)))}">${html(parentName)}</a>${via ? ", which reports its prices, finances and quality" : ""}.</p>`
    : c.successor ? `<p class="hp-parent">CMS lists <a href="${html(hospitalPath(String(c.successor)))}">${html(String(c.successor).replace("facility:", "CCN "))}</a> as its successor.</p>` : "";
  const tiles = [
    own ? tile(`CMS stars${releaseMonth(own.release) ? " · " + releaseMonth(own.release) : ""}`, typeof own.stars === "number" ? `${own.stars} of 5` : "Not rated", "#quality") : "",
    files.length && drugs?.drugs != null ? tile("Part B drugs", count(Number(drugs.drugs)), "#drugs") : files.length ? tile("Price files", count(files.length), "#prices") : "",
    contracts?.active != null && p340?.status !== "none" ? tile("Active 340B contracts", count(Number(contracts.active)), "#program-340b") : "",
    typeof p340?.dsh_pct === "number" ? tile("DSH percentage", `${p340.dsh_pct.toFixed(2)}%`, "#program-340b") : "",
  ].filter(Boolean).join("");

  const recordCounts = ((c.records as Row)?.by_track as Record<string, number>) ?? {};
  const tracks = Object.entries(recordCounts).sort((a, b) => b[1] - a[1]);
  // The VA comparison is filed under the station number, so a track can name its own subject.
  const subjects = (((c.records as Row)?.subjects ?? (src.records as Row)?.subjects) as Record<string, string> | undefined) ?? {};
  const recordsPath = (id: unknown, track: string) => `${base}?view=records&subject_id=${encodeURIComponent(subjects[track] ?? String(id))}&track=${encodeURIComponent(track)}`;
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
    ${typeof p340.dsh_pct === "number" && p340.dsh_period_end ? `<p>DSH period ending ${html(String(p340.dsh_period_end))}</p>` : ""}
    ${links([["Contract pharmacies", `${base}?view=340b&subject=${encodeURIComponent(String(p340.entity_id ?? c.id))}#network`],
      ["DSH comparison", typeof p340.dsh_pct === "number" ? `${base}?view=340b#dsh` : null]])}
    ${Array.isArray(p340.audits) && p340.audits.length ? `<details><summary>HRSA audits (${p340.audits.length})</summary><ul>${(p340.audits as Row[]).map(audit =>
      `<li>${audit.record_id ? `<a href="${base}?view=records&amp;id=${encodeURIComponent(String(audit.record_id))}">FY ${html(String(audit.fiscal_year))}</a>` : html(String(audit.fiscal_year))} · ${html((audit.findings as string[] ?? []).join(", ") || "No findings listed")}</li>`).join("")}</ul></details>` : ""}`
    : p340?.prior_participation ? earlierProgram(p340, name) : none(p340?.status_label ? `No 340B registration. ${p340.status_label}.` : "No 340B registration in the HRSA records."));
  // Form 990: return loaded, does not file (with the reason), or whose return covers it. Never more than the evidence says.
  const form990 = returnStatus.find((r) => r.ccn === String(c.ccn)) ?? returnStatus.find((r) => r.ccn === String(src.ccn));
  const filers = (form990?.filers ?? []).map((f) => ({ ...f, shown: filerName(f.ein) ?? displayName(f.name) })).sort((a, b) => b.years.slice(-4).localeCompare(a.years.slice(-4)));
  const form990Note = form990 && !filers.length ? `<p class="hp-aka">Form 990: ${html(form990.label)}</p>` : "";
  // The returns, drawn. Until the drawing is ready, and without it, the filers' names lead to their returns.
  const drawnReturns = filers.length ? `<div class="drawing" data-drawing="finances" data-from="${api}${drawingsRoute}/finances" data-filers="${html(JSON.stringify(filers.map((f) => [f.ein, f.shown, f.years])))}">
      <p>Form 990 filed by ${filers.map((f) => `<a href="${base}?view=finances&amp;filer=${f.ein}">${html(f.shown)}</a>, ${html(f.years)}`).join("; ")}</p></div>` : "";
  const wholeNumber = via ? `<p class="hp-aka">Reported by ${html(parentName)} for its whole Medicare number.</p>`
    : campuses.length > 1 ? `<p class="hp-aka">Reported for all ${campuses.length} campuses.</p>` : "";
  const finances = section("finances", "hospital-finances", "Finances", drawnReturns + form990Note + (l.finances && src.county_fips ?
    links([["Compare cost reports", `${base}?view=finances&cms_county=${src.county_fips}#facilities`], ["Cost reports (CSV)", relative(l.finances, origin) + "&format=csv"],
      ["Financial filings", recordCounts["healthcare-finance"] ? recordsPath(c.id, "healthcare-finance") : null]]) + wholeNumber
    : none(c.type === "veterans" ? "VA hospitals file no Medicare cost report." : "No Medicare cost report in our data.")));
  const quality = section("quality", "hospital-quality", "Quality and safety", via
    ? `<p>Medicare reports quality for ${html(parentName)}’s whole Medicare number. See <a href="${html(hospitalPath(String(c.parent)))}#quality">its ratings and measures</a>.</p>`
    : q ? `
    ${hospitalGraphics(c)}
    ${qualityComparison(q, campuses.length > 1 ? `Whole Medicare number, ${campuses.length} campuses: ${coverNames}` : "")}
    ${qualityPeriods(q, status.startsWith("Closed") || status.startsWith("Medicare number ended") ? status : null)}
    <p class="hp-aka">CMS Care Compare${releaseMonth(q.release) ? " · released " + html(releaseMonth(q.release)) : ""}${q.birthing_friendly === true || q.birthing_friendly === "Yes" ? " · Birthing-friendly designation" : ""}</p>
    ${links([...qualityTracks.map(([track, n]): [string, string] => [`${recordTrackLabel(track)} (${count(n)})`, recordsPath(src.id, track)]),
      ["Infection comparisons", src.county_fips ? `${base}?view=infections&county=${src.county_fips}` : null]])}`
    : qualityTracks.length ? `<p>${c.status === "closed" ? "Last results before closing" : "Quality records"}</p>
      ${links(qualityTracks.map(([track, n]): [string, string] => [`${recordTrackLabel(track)} (${count(n)})`, recordsPath(src.id, track)]))}`
    : none(noNumber ? "No Medicare number, so no CMS Care Compare ratings." : c.type === "psychiatric" ? "No CMS psychiatric quality measures available here." : "No CMS Care Compare data here."));
  // Names the hospital's sources file it under, one row each. Campus names and spellings that differ only in case,
  // punctuation, "Inc." or "The" are left out; names we also publish it under join the same table.
  const skip = new Set([sameName(name), ...sites.map(x => sameName(String(x.name))), ...((covers?.campuses as Row[] | undefined) ?? []).map(x => sameName(String(x.name)))]);
  const filedRows = new Map<string, { name: string; source: string[] }>();
  for (const f of (c.filed_as as Row[] | undefined) ?? []) {
    const key = sameName(String(f.name));
    if (!key || skip.has(key)) continue;
    const row = filedRows.get(key) ?? { name: displayName(String(f.name)), source: [] };
    row.source.push(...(f.sources as string[] ?? []));
    filedRows.set(key, row);
  }
  for (const n of (c.names as string[] | undefined) ?? []) {
    const key = sameName(n);
    if (key && !skip.has(key) && !filedRows.has(key)) filedRows.set(key, { name: displayName(n), source: ["Also published as"] });
  }
  const filedNames = filedRows.size ? `<details><summary>Filed names (${filedRows.size})</summary><table class="hp-quality hp-names">
    <thead><tr><th scope="col">Name</th><th scope="col">Source</th></tr></thead>
    <tbody>${[...filedRows.values()].map(r => `<tr><th scope="row">${html(r.name)}</th><td>${html([...new Set(r.source)].join(", "))}</td></tr>`).join("")}</tbody></table></details>` : "";
  const history = section("history", "hospital-history", "History and campuses", sites.length ? `
    <ul class="hp-sites">${sites.map(s => `<li><a href="${base}?view=history&amp;site=${encodeURIComponent(String(s.site_id))}">${html(campusLabel(s.name))}</a></li>`).join("")}</ul>
    ${((covers?.campuses as Row[] | undefined) ?? []).filter(x => !sites.some(s => s.site_id === x.site_id)).length ? `<p>Other linked sites:</p><ul class="hp-sites">${((covers?.campuses as Row[]) ?? []).filter(x => !sites.some(s => s.site_id === x.site_id)).map(x => `<li><a href="${base}?view=history&amp;site=${encodeURIComponent(String(x.site_id))}">${html(campusLabel(x.name))}</a>${x.kind === "outpatient" ? " · outpatient site" : x.relationship === "shared-price-file" ? " · shared price file" : ""}</li>`).join("")}</ul>` : ""}`
    : none("No state licence history linked."));
  const ownershipNote = checked ? `<details><summary>Ownership: ${html(String(checked.value))}${checked.status === "unresolved" ? " (not settled)" : ""}</summary>
    <p>${html(String(checked.basis))}${checked.medicare && checked.medicare !== checked.value ? ` Medicare’s Care Compare lists: ${html(String(checked.medicare))}.` : ""}</p>
    ${Array.isArray(checked.evidence) && checked.evidence.length ? `<ul>${(checked.evidence as string[]).map(e => `<li>${html(e)}</li>`).join("")}</ul>` : ""}</details>` : "";
  const bedNote = bedTable(c.bed_counts as Row | undefined);
  const sources = section("sources", "source", "Source records", `
    <p>${identifiers.map(v => html(String(v))).join(" · ")}</p>
    ${noNumber && c.no_medicare_number ? `<p>${html(String(c.no_medicare_number))}</p>` : ""}
    ${filedNames}${bedNote ? `<details><summary>Bed counts${c.beds ? ": " + num(c.beds) + " certified" : licensedBeds ? ": " + num(licensedBeds.count) + " licensed" : ""}</summary>${bedNote}</details>` : ""}${ownershipNote}
    ${tracks.length ? `<ul class="hp-tracks">${tracks.map(([track, n]) => `<li><a href="${html(recordsPath(c.id, track))}">${html(recordTrackLabel(track))}</a><span>${count(n)}</span></li>`).join("")}</ul>` : ""}
    ${links([["Profile JSON", `${api}/hospitals/${encodeURIComponent(String(c.id))}`],
      ["340B JSON", registered ? relative(l.program_340b, origin) : null], ["Pharmacies JSON", registered ? relative(l.contract_pharmacies, origin) : null],
      ...files.map((f, i): [string,string] => [`Price file${files.length > 1 ? " " + (i + 1) : ""} JSON`, `${api}/hospital-prices?file=${encodeURIComponent(String(f.id))}`])])}`);

  return { status: 200, title: name, content: `<div class="hospital-profile">
    <p class="hp-crumbs"><a href="${base}?view=hospital-index">Hospitals</a> › <a href="${base}?view=hospital-index&amp;county=${html(String(c.county_fips))}">${html(countyFull(String(c.county_fips)))}</a></p>
    <h1>${html(name)}</h1>
    ${facts.length ? `<p class="hp-facts">${facts.map(f => html(f)).join(" · ")}</p>` : ""}
    ${parent}
    ${priceOnly ? `<p class="hp-aka">${html(campusScope)}</p>` : ""}
    ${reportingHospital(src) ? `<p><a href="${base}?view=compare&amp;hospital_a=${encodeURIComponent(String(src.id))}#compare-hospitals">
      ${via ? "Compare the reporting hospital" : "Compare with another hospital"}</a></p>` : ""}
    ${tiles ? `<div class="hp-tiles">${tiles}</div>` : ""}
    <div class="hp-body"><div>${quality}${prices}${drawnReturns ? "" : finances}</div><div>${program}${history}${sources}</div></div>
    ${drawnReturns ? finances : ""}
  </div>` };
}


export async function hospitalCompareView(db: CommonsDb, params: URLSearchParams, origin: string) {
  const county = countyParam(params) ?? "";
  const c = (key: string) => county ? `&${key}=${county}` : "";
  const roster = (await hospitalDirectoryData(db, "", origin))?.rows ?? [];
  const filters = new URLSearchParams({ view: "compare", ...(county ? { county } : {}) });
  const comparison = await comparisonPanel(db, params, origin, roster, filters);
  const items: [IconName, string, string, string][] = [
    ["hospital-finances", "Finances", `${base}?view=finances${c("cms_county")}`, "Revenue, margins and tax filings"],
    ["hospital-quality", "Overall star ratings", `${base}?view=hospitals&source=${encodeURIComponent("hospital-quality:cms-hospital-overall-stars-2026-11")}${c("county")}`, "CMS Care Compare, November 2026"],
    ...(!isComparing(params) ? [
      ["clinical-care", "Emergency visit times", `${base}/graphics/emergency-visits`, "Median visit length in 2025"],
      ["hospital-quality", "Patient surveys", `${base}/graphics/patient-surveys`, "What patients reported about 2025 stays"],
    ] as [IconName, string, string, string][] : []),
    ["disease-research", "Infections", `${base}?view=infections${c("county")}`, "Hospital rates vs. national benchmarks"],
    ["clinical-care", "Readmissions", `${base}?view=measures&dataset=${encodeURIComponent("regional:cms-hospital-readmissions-2026-11")}`, "30-day readmissions by condition"],
    ["dataset", "Reporting by topic", `${base}?view=hospitals${c("county")}`, "Staffing, ownership and inspections"],
    ["hospital-history", "History", `${base}?view=history${c("county")}`, "Openings, closures, mergers and name changes"],
    ["regional", "Coverage", `${base}?view=hospital-coverage${c("county")}`, "Available data by site"],
    ["institution", "Licensed sites", `${base}?view=hospital-sites${c("county")}`, "State rosters for inpatient and outpatient care"],
  ];
  return { status: 200, title: "Compare hospitals", content: `<div class="hospital-compare">
    <h1 class="sr-only">Compare hospitals</h1>
    ${comparison}
    <h2 class="hc-related-h">More ways to compare</h2>
    <ul class="hc-list">${items.map(([glyph, label, href, note]) => `<li><a href="${html(href)}">${icon(glyph)}<span><strong>${html(label)}</strong><small>${html(note)}</small></span></a></li>`).join("")}</ul>
  </div>` };
}
