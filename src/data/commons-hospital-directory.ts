import { icon, type IconName } from "../ingest/public-directory-icons";
import { count, html, searchInput } from "../ingest/public-directory-ui";
import type { CommonsDb } from "./commons";
import { QueryError, countyNames } from "./commons-query";
import { countyParam, unifiedData } from "./commons-unified";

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
const typeChoices = ["acute", "cancer", "childrens", "psychiatric", "rehabilitation", "long_term", "veterans"] as const;
const showChoices = [["open", "Open hospitals"], ["former", "Closed, units and programs"], ["all", "All, past and present"]] as const;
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

// Each row shows five marks; the glyphs are drawn once as symbols and reused, which keeps a
// 115-row list small.
const symbols = () => `<svg class="hd-symbols" aria-hidden="true" hidden>${dataKinds.map(([, glyph]) =>
  icon(glyph).replace(/^<svg[^>]*>/, `<symbol id="hd-${glyph}" viewBox="0 0 20 20">`).replace(/<\/svg>$/, "</symbol>")).join("")}</svg>`;

function marks(data: Row) {
  return `<span class="hd-marks">${dataKinds.map(([key, glyph, label]) => {
    const has = Boolean(data[key]);
    const name = label + (has ? "" : ", not in our data yet");
    return `<span class="hd-mark${has ? "" : " is-missing"}" title="${html(name)}"><svg class="glyph" role="img" aria-label="${html(name)}" viewBox="0 0 20 20" width="20" height="20" focusable="false"><use href="#hd-${glyph}"/></svg></span>`;
  }).join("")}</span>`;
}

/** The Hospitals page: one search, every filter in one row, and the list straight away. */
export async function hospitalDirectoryView(db: CommonsDb, params: URLSearchParams, origin: string) {
  const q = (params.get("q") ?? "").trim();
  if (q.length > 160) throw new QueryError("Use up to 160 characters to search for a hospital.");
  const county = countyParam(params) ?? "";
  const type = params.get("type") ?? "";
  if (type && !(typeChoices as readonly string[]).includes(type)) throw new QueryError("Choose a hospital type from the list.");
  const has = params.get("has") ?? "";
  if (has && !dataKinds.some(([k]) => k === has)) throw new QueryError("Choose a kind of data from the list.");
  const show = params.get("show") ?? "open";
  if (!showChoices.some(([v]) => v === show)) throw new QueryError("Choose which hospitals to show.");
  const sort = params.get("sort") ?? "name";
  if (!sortChoices.some(([v]) => v === sort)) throw new QueryError("Choose a sort order.");

  const listed = await unifiedData(db, `/hospitals?status=all&size=100${county ? "&county=" + county : ""}`, origin);
  if (listed.status === 503) return { status: 200, title: "Hospitals", content: `<h1>Hospitals</h1><p>The hospital list is being loaded. Try again shortly.</p>` };
  let rows = (listed.body.hospitals as Row[]) ?? [];
  let after = listed.body.next_after as string | null;
  while (after) { // the list holds about 115 hospitals; at most one more page
    const more = await unifiedData(db, `/hospitals?status=all&size=100${county ? "&county=" + county : ""}&after=${encodeURIComponent(after)}`, origin);
    rows = rows.concat((more.body.hospitals as Row[]) ?? []);
    after = more.body.next_after as string | null;
  }
  // A name search goes through the Commons search, so campuses and former names find their hospital.
  let matched: Map<string, string> | undefined;
  if (q) {
    const found = await unifiedData(db, `/search?kind=hospital&size=50&q=${encodeURIComponent(q)}`, origin);
    if (found.status !== 200) throw new QueryError(String(found.body.message ?? "Try another search."));
    matched = new Map();
    for (const r of (found.body.results as Row[]) ?? []) if (!matched.has(String(r.id))) matched.set(String(r.id), String(r.name));
  }
  // Open hospitals and their campuses; closed hospitals and transplant programs are "former" or "all".
  const open = (r: Row) => r.status === "open" || r.status === "listed" || r.status === "unit";
  const list = rows.filter((r) => (show === "all" || (show === "open" ? open(r) : !open(r)))
    && (!type || r.type === type) && (!has || Boolean((r.data as Row | undefined)?.[has])) && (!matched || matched.has(String(r.id))));
  const byName = (a: Row, b: Row) => String(a.name).localeCompare(String(b.name));
  list.sort(sort === "county" ? (a, b) => String(a.county).localeCompare(String(b.county)) || byName(a, b)
    : sort === "stars" ? (a, b) => (Number(b.stars ?? -1) - Number(a.stars ?? -1)) || byName(a, b) : byName);

  const active = [county, type, has, show !== "open" ? show : ""].filter(Boolean).length;
  const cleared = `${base}?view=hospital-index`;
  const csv = `${api}/hospitals?` + new URLSearchParams({ ...(county ? { county } : {}), status: show === "open" ? "open" : "all",
    ...(type ? { type } : {}), ...(has ? { has } : {}), format: "csv" });
  const items = list.map((row) => {
    // A campus in the chosen county that files under a hospital elsewhere is listed by its own name.
    const campus = county && row.county_fips !== county ? ((row.elsewhere as Row[] | undefined) ?? []).find((e) => e.county_fips === county) : undefined;
    const r: Row = campus ? { ...row, name: campus.name, city: campus.city, county: countyNames[county], status: "unit", parent_name: row.name } : row;
    const matchName = matched?.get(String(r.id));
    const extra = matchName && matchName.toLowerCase() !== String(r.name).toLowerCase() ? `Matched “${matchName}”` : "";
    const place = r.county_fips === county || !county ? r.county : countyNames[county];
    const meta = [r.status === "unit" && r.parent_name ? `Campus of ${displayName(String(r.parent_name))}` : typeLabels[String(r.type)] ?? "",
      [r.city, place ? place + " County" : ""].filter(Boolean).join(", "),
      `CCN ${r.ccn}`, !campus && Number(r.sites) > 1 ? `${r.sites} campuses` : "", stars(r.stars),
      r.has_340b && r.has_340b !== "none" ? `340B ${r.has_340b}` : "", r.status === "closed" ? "Closed" : r.status === "program" ? "Transplant program" : "", extra]
      .filter(Boolean).map((v) => html(String(v))).join(" · ");
    return `<li class="hd-row"><div><a class="hd-name" href="${html(hospitalPath(String(row.id)))}">${html(displayName(String(r.name)))}</a><p class="hd-meta">${meta}</p></div>${marks((r.data as Row) ?? {})}</li>`;
  }).join("");
  const counties = Object.entries(countyNames).sort((a, b) => a[1].localeCompare(b[1]));
  const campuses = list.filter((r) => r.status === "unit" || (county && r.county_fips !== county)).length;
  const noun = show === "open" ? (type ? (typeLabels[type] ?? "").toLowerCase() + " hospital" : "open hospital") : "hospital";
  return { status: 200, title: "Hospitals", content: `<div class="hospital-directory">${symbols()}
    <h1 class="sr-only">Hospitals</h1>
    <form id="research-form" class="research-search" action="${base}" method="get" role="search">
      <input type="hidden" name="view" value="hospital-index">
      ${searchInput(q, "Hospital, campus, system, city, CCN or 340B ID", { label: undefined })}
    </form>
    <div class="filter-row" id="research-filters"><div class="filter-controls">
      ${select("type", "Hospital type", typeChoices.map((t) => [t, typeLabels[t]!] as const), type, "All types")}
      ${select("county", "County", counties, county, "All counties")}
      ${select("has", "Data", dataKinds.map(([k, , l]) => [k, l === "Price file" ? "With a price file" : "With " + l.toLowerCase() + " data"] as const), has, "Any data")}
      ${select("show", "Show", showChoices, show)}
      <button class="button secondary filter-submit" type="submit" form="research-form">Apply</button>
      ${active || q ? `<a class="filter-clear" href="${cleared}">Clear</a>` : ""}
    </div></div>
    <section class="research-results hd-results" aria-label="Hospitals">
      <div class="results-bar"><p class="hd-count">${icon("institution")} <strong>${count(list.length - campuses)}</strong> ${noun}${list.length - campuses === 1 ? "" : "s"}${campuses ? ` and <strong>${count(campuses)}</strong> ${campuses === 1 ? "campus" : "campuses"}` : ""}${county ? " in " + html(countyNames[county]!) + " County" : ""}</p>
        <p class="results-meta">${select("sort", "Sort by", sortChoices, sort)}<a href="${html(csv)}">CSV</a></p></div>
      <p class="hd-legend">${dataKinds.map(([, glyph, label]) => `<span>${icon(glyph)} ${html(label)}</span>`).join("")}<span class="hd-legend-note">Dashed: not in our data yet</span></p>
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
const ratio = (v: unknown) => typeof v === "string" || typeof v === "number" ? Number(v).toFixed(2) + "×" : "";
const commaList = (items: string[]) => items.length < 3 ? items.join(" and ") : items.slice(0, -1).join(", ") + " and " + items.at(-1);

/** One page per hospital: summary tiles, then every kind of data on one scrolling page. */
export async function hospitalProfileView(db: CommonsDb, params: URLSearchParams, origin: string) {
  const id = (params.get("id") ?? "").trim();
  if (!id) return hospitalDirectoryView(db, params, origin);
  const found = await unifiedData(db, `/hospitals/${encodeURIComponent(id)}`, origin);
  if (found.status === 300) {
    const choices = (found.body.choices as Row[]).filter((c) => c.kind === "hospital");
    return { status: 200, title: "Choose a hospital", content: `<h1>Choose a hospital</h1><p>${html(id)} names more than one hospital.</p>
      <ul>${choices.map((c) => `<li><a href="${html(hospitalPath(String(c.id)))}">${html(String(c.id))}</a></li>`).join("")}</ul>` };
  }
  if (found.status === 400) throw new QueryError(String(found.body.message ?? "Invalid hospital identifier."));
  if (found.status !== 200) return { status: 404, title: "Hospital not found", content: `<h1>Hospital not found</h1><p>No hospital has this identifier. <a href="${base}?view=hospital-index&amp;q=${encodeURIComponent(id)}">Search hospitals</a>.</p>` };
  const c = found.body;
  const name = displayName(String(c.name));
  // A campus with its own CMS number reports prices, finances and quality under its parent hospital.
  let via: Row | null = null;
  if (c.status === "unit" && c.parent) {
    const parent = await unifiedData(db, `/hospitals/${encodeURIComponent(String(c.parent))}`, origin);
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
    c.beds ? `${c.beds} beds` : "", `CCN ${c.ccn}`, ...((ids.ein as string[]) ?? []).map((e) => `EIN ${e.slice(0, 2)}-${e.slice(2)}`)].filter(Boolean);
  const parentName = displayName(String(c.parent_name ?? via?.name ?? String(c.parent ?? "").replace("facility:", "CCN ")));
  const parent = c.parent ? `<p class="hp-parent">Campus of <a href="${html(hospitalPath(String(c.parent)))}">${html(parentName)}</a>${via ? ", which reports its prices, finances and quality" : ""}.</p>`
    : c.successor ? `<p class="hp-parent">CMS lists <a href="${html(hospitalPath(String(c.successor)))}">${html(String(c.successor).replace("facility:", "CCN "))}</a> as its successor.</p>` : "";
  // The first linked site is the one that reports; the others are its campuses.
  const campusNames = sites.slice(1).map((s) => displayName(String(s.name))).filter((n) => n.toLowerCase() !== name.toLowerCase());
  const latest = files.map((f) => String(f.updated ?? "")).filter(Boolean).sort().at(-1);

  const tiles = [
    q && typeof q.stars === "number" ? tile("Overall rating", `${q.stars} of 5`, "CMS stars", "#quality") : q ? tile("Overall rating", "Not rated", "by CMS", "#quality") : "",
    drugs ? tile("Plan drug prices", ratio(drugs.negotiated_median), `of Medicare’s limit, ${drugs.drugs} drugs`, "#prices") : files.length ? tile("Price files", String(files.length), latest ? "updated " + latest : "standard charges", "#prices") : "",
    contracts && p340?.status !== "none" ? tile("340B pharmacies", count(Number(contracts.active ?? 0)), "active contracts", "#program-340b") : "",
    typeof p340?.dsh_pct === "number" ? tile("DSH percentage", `${(p340.dsh_pct as number).toFixed(1)}%`, "DSH hospitals qualify above 11.75%", "#program-340b") : "",
  ].filter(Boolean).join("");

  const recordCounts = ((c.records as Row)?.by_track as Record<string, number>) ?? {};
  const qualityRecords = Object.entries(recordCounts).filter(([t]) => t.startsWith("hospital-quality") || t === "health-measures").reduce((s, [, n]) => s + n, 0);
  const groups = (q?.groups as Record<string, Row> | undefined) ?? undefined;
  const groupNames: Record<string, string> = { mortality: "Mortality", safety: "Safety", readmission: "Readmission" };
  const groupLine = groups ? Object.entries(groupNames).flatMap(([key, label]) => {
    const g = groups[key];
    if (!g || g.measures == null || g.better == null) return [];
    return [`${label}: ${g.better} better, ${g.no_different} no different, ${g.worse} worse than the nation`];
  }) : [];

  const prices = section("prices", "hospital-prices", "Prices and drugs", files.length ? `
      <p>${count(files.length)} standard-charge ${files.length === 1 ? "file" : "files"}${latest ? ", latest updated " + html(latest) : ""}.${drugs ? ` Across ${drugs.drugs} Part B drugs, the median negotiated price is ${ratio(drugs.negotiated_median)} Medicare’s payment limit.` : ""}</p>
      <ul class="hp-files">${files.map((f) => `<li><a href="${html(base + "?view=prices&file=" + encodeURIComponent(String(f.id)))}">${html(String(f.name))}</a><small>${html(String(f.updated ?? ""))}</small></li>`).join("")}</ul>
      ${links([["Drug prices against Medicare", drugs ? relative((l.drug_prices as string[])?.[0], origin) : null], ["Price file data (JSON)", relative((l.hospital_prices as string[])?.[0], origin)]])}`
    : none("No indexed standard-charge file yet."));
  const program = section("program-340b", "hospital-340b", "340B drug pricing", p340 && p340.status !== "none" ? `
      <p>${html(String(p340.status)[0]!.toUpperCase() + String(p340.status).slice(1))}${(p340.registrations as Row[] | undefined)?.length ? " (" + html((p340.registrations as Row[]).map((r) => String(r.id_340b)).join(", ")) + ")" : ""}.${contracts ? ` ${count(Number(contracts.active ?? 0))} active contract pharmacies, ${count(Number(contracts.ended ?? 0))} ended.` : ""}${Array.isArray(p340.audits) && p340.audits.length ? ` ${p340.audits.length} HRSA ${p340.audits.length === 1 ? "audit" : "audits"}.` : ""}</p>
      ${links([["Contract pharmacies", relative(l.contract_pharmacies, origin)], ["340B entity record", relative(l.program_340b, origin)]])}`
    : typeof p340?.dsh_pct === "number" ? `<p>Not registered. Latest DSH percentage ${(p340.dsh_pct as number).toFixed(1)}%.</p>` : none("Not a 340B covered entity in the HRSA records."));
  const finances = section("finances", "hospital-finances", "Finances", l.finances && src.county_fips ? `
      <p>Medicare cost reports${(ids.ein as string[] | undefined)?.length ? " and the IRS Form 990 of the filing organization" : ""}.</p>
      ${links([["Compare with other hospitals", `${base}?view=finances&cms_county=${src.county_fips}`], ["Cost-report figures (CSV)", relative(l.finances, origin) + "&format=csv"]])}`
    : none(c.type === "veterans" ? "VA hospitals file no Medicare cost report." : "No Medicare cost report in our data."));
  const quality = section("quality", "hospital-quality", "Quality and safety", q ? `
      <p>${typeof q.stars === "number" ? `${q.stars} of 5 stars overall` : "No overall star rating"}${q.release ? ` (CMS, ${html(String(q.release))})` : ""}.${q.birthing_friendly ? " Birthing-friendly designation." : ""}</p>
      ${groupLine.length ? `<ul class="hp-groups">${groupLine.map((g) => `<li>${html(g)}</li>`).join("")}</ul>` : ""}
      ${links([[`All ${count(qualityRecords)} quality records`, qualityRecords ? `${base}?view=records&subject_id=${encodeURIComponent(String(c.id))}` : null], ["Infection comparisons", `${base}?view=infections&county=${c.county_fips}`]])}`
    : none(c.type === "psychiatric" ? "CMS psychiatric quality measures are not loaded yet." : "Not in CMS Care Compare."));
  const history = section("history", "hospital-history", "History and campuses", sites.length ? `
      <ul class="hp-sites">${sites.map((s) => `<li><a href="${html(`${base}?view=history&site=${encodeURIComponent(String(s.site_id))}`)}">${html(displayName(String(s.name)))}</a></li>`).join("")}</ul>
      ${((c.names as string[]) ?? []).length > 1 ? `<p class="hp-aka">Also filed as ${html(commaList(((c.names as string[]) ?? []).slice(1).map(displayName)))}.</p>` : ""}`
    : none("No state licence history linked."));
  const sources = section("sources", "source", "Sources", `
      <ul class="hp-tracks">${Object.entries(recordCounts).map(([track, n]) => `<li><a href="${html(`${base}?view=records&subject_id=${encodeURIComponent(String(c.id))}&track=${encodeURIComponent(track)}`)}">${html(track)}</a> <span>${count(n)}</span></li>`).join("")}</ul>
      <p class="hp-api">Same data: <a href="${html(`${api}/hospitals/${encodeURIComponent(String(c.id))}`)}">${html(`${api}/hospitals/${c.id}`)}</a></p>`);

  return { status: 200, title: name, content: `<div class="hospital-profile">
    <p class="hp-crumbs"><a href="${base}?view=hospital-index">Hospitals</a> › <a href="${base}?view=hospital-index&amp;county=${c.county_fips}">${html(String(c.county))} County</a></p>
    <h1>${html(name)}</h1>
    <p class="hp-facts">${facts.map((f) => html(f)).join(" · ")}</p>
    ${campusNames.length ? `<p class="hp-campuses">Campuses: ${html(commaList(campusNames))}</p>` : ""}${parent}
    ${tiles ? `<div class="hp-tiles">${tiles}</div>` : ""}
    <nav class="hp-jump" aria-label="On this page">${[["prices", "Prices"], ["program-340b", "340B"], ["finances", "Finances"], ["quality", "Quality"], ["history", "History"], ["sources", "Sources"]]
      .map(([a, t]) => `<a href="#${a}">${t}</a>`).join("")}</nav>
    ${prices}${program}${finances}${quality}${history}${sources}
  </div>` };
}

/** Comparisons across hospitals, which used to be separate tabs. */
export function hospitalCompareView(params: URLSearchParams) {
  const county = countyParam(params) ?? "";
  const c = (key: string) => county ? `&${key}=${county}` : "";
  const items: [IconName, string, string, string][] = [
    ["hospital-finances", "Finances", `${base}?view=finances${c("cms_county")}`, "Revenue, costs, margins and IRS filings by hospital and year"],
    ["hospital-quality", "Overall star ratings", `${base}?view=hospitals&source=${encodeURIComponent("hospital-quality:cms-hospital-overall-stars-2026-11")}${c("county")}`, "CMS Care Compare, November 2026"],
    ["hospital-quality", "Infections", `${base}?view=infections${c("county")}`, "Healthcare-associated infections against the national benchmark"],
    ["hospital-quality", "Readmissions", `${base}?view=measures&dataset=${encodeURIComponent("regional:cms-hospital-readmissions-2026-11")}`, "30-day readmissions by condition"],
    ["dataset", "Reporting by topic", `${base}?view=hospitals${c("county")}`, "Staffing, licensing, ownership, inspections, energy and more"],
    ["hospital-history", "History", `${base}?view=history${c("county")}`, "Openings, closures, mergers and name changes"],
    ["institution", "Coverage", `${base}?view=hospital-coverage${c("county")}`, "Which data we hold for each hospital site"],
    ["institution", "Licensed sites", `${base}?view=hospital-sites${c("county")}`, "Every site on the state hospital rosters, inpatient and outpatient"],
  ];
  return { status: 200, title: "Compare hospitals", content: `<div class="hospital-compare">
    <h1 class="sr-only">Compare hospitals</h1>
    <ul class="hc-list">${items.map(([glyph, label, href, note]) => `<li><a href="${html(href)}">${icon(glyph)}<span><strong>${html(label)}</strong><small>${html(note)}</small></span></a></li>`).join("")}</ul>
  </div>` };
}
