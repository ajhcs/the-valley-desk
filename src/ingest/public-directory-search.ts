import { adjustment, estimateParts, observationPeriod, placesReleases } from "../data/commons-units";
import { commonsPath, findMeasures, geoLabels, type CommonsDb } from "../data/commons";
import { browsePath, counties, noProjects } from "./public-directory-data";
import { renderDirectoryPage, type DirectoryNav } from "./public-directory-page";
import { requestsPriceFile } from "../data/hospital-price-names";
import { publishedShortcuts, shortcuts } from "./public-directory-shortcuts";
import { interpretQuestion } from "./public-directory-query";
import { html, searchInput } from "./public-directory-ui";

const path = "/discover/search";
const pageSize = 6;
// The Commons permits an offset of at most 5,000 rows.
const maxPage = 1 + Math.floor(5000 / pageSize);
type Question = ReturnType<typeof interpretQuestion>;
type Hit = { href: string; title: string; source: string };

// Readers' words for publisher terminology. The titles and links in the result still come from the catalog.
const siteTerms: Record<string, string> = {
  "regional:hrsa-health-center-sites": "clinics community health centers FQHC",
  "regional:nj-naloxone365": "naloxone Narcan pharmacies",
  "regional:philadelphia-free-food-meal-sites": "free meals food pantry pantries",
  "regional:food-sites-region": "free meals food pantry pantries summer meals",
  "regional:nj-acute-care-facilities": "hospitals",
};
function stem(word: string) {
  return word.replace(/ies$/, "y").replace(/s$/, "");
}

async function matchingSites(db: CommonsDb, question: Question): Promise<Hit[]> {
  const fips = question.counties.map((c) => c.fips);
  // At most nine indexed probes per site catalog. No address or observation table scan.
  const coverage = fips.map(() => " AND EXISTS(SELECT 1 FROM places p WHERE p.dataset_id=d.id AND p.county_fips=?)").join("");
  const sql = "SELECT d.id,d.title,d.publisher FROM datasets d WHERE kind='places'" + coverage + " ORDER BY d.title";
  const statement = db.prepare(sql);
  const found = await (fips.length ? statement.bind(...fips) : statement).all<{ id: string; title: string; publisher: string }>();
  return found.results.filter((d) => {
    const keys = (d.title + " " + d.publisher + " " + d.id + " " + (siteTerms[d.id] ?? "")).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    return question.terms.every((term) => keys.some((word) => stem(word) === stem(term)));
  }).map((d) => ({ href: detailUrl("places", d.id, question), title: d.title, source: d.publisher }));
}

function detailUrl(field: string, value: string, question: Question, period = question.period) {
  const params = new URLSearchParams([[field, value]]);
  if (field === "measure" && period) params.set("period", period);
  for (const county of question.counties) params.append("county", county.name);
  return `${commonsPath}?${params}`;
}

const redirect = (location: string) => new Response(null, {
  status: 302, headers: { location, "cache-control": "no-store", "x-robots-tag": "noindex" },
});

type Measures = Awaited<ReturnType<typeof findMeasures>>["measures"];
type Snapshot = {
  measure_id: string; geo_id: string; period: string; sex: string; age: string; race: string; other: string;
  value: number | null; suppressed: number;
};

// A county question gets a preview only when the exact filters lead to a
// single unstratified county row. Two indexed rows suffice to rule out a
// preview. Never pick a subgroup or combine estimates across periods.
async function countySnapshots(db: CommonsDb, question: Question, measures: Measures) {
  const snapshots = new Map<string, Snapshot>();
  const county = question.counties[0];
  const selected = measures.filter((m) => m.geo_types.length === 1 && m.geo_types[0] === "county");
  if (question.counties.length !== 1 || !county || !selected.length) return snapshots;
  const statement = `SELECT * FROM (SELECT measure_id,geo_id,period,sex,age,race,other,value,suppressed
    FROM observations WHERE measure_id=? AND county_fips=?${question.period ? " AND period=?" : ""} LIMIT 2)`;
  const { results } = await db.prepare(selected.map(() => statement).join(" UNION ALL "))
    .bind(...selected.flatMap((m) => [m.id, county.fips, ...(question.period ? [m.searchPeriod ?? question.period] : [])])).all<Snapshot>();
  for (const { id } of selected) {
    const matches = results.filter((r) => r.measure_id === id);
    const row = matches[0];
    if (matches.length === 1 && row?.geo_id === "county:" + county.fips && !row.sex && !row.age && !row.race && !row.other) {
      snapshots.set(id, row);
    }
  }
  return snapshots;
}

function measureResults(measures: Measures, snapshots: Map<string, Snapshot>, question: Question, pager: string) {
  if (!measures.length) return "";
  const groups = new Map<number, Measures>();
  for (const measure of measures) {
    const group = groups.get(measure.position!) ?? [];
    group.push(measure);
    groups.set(measure.position!, group);
  }
  const notices = new Map<string, string>();
  const sections = new Map<string, string[]>();
  function entry(m: Measures[number]) {
    const row = snapshots.get(m.id);
    const { scale, qualifier, format } = estimateParts(m.id, m.unit);
    const survey = placesReleases[m.dataset_id];
    const period = row?.period ?? question.period ?? (m.period_start && m.period_end && m.period_start !== m.period_end
      ? m.period_start + "–" + m.period_end : m.period_start ?? "");
    const time = observationPeriod(m.dataset_id, period, m.id);
    const type = adjustment(m.id, m.label);
    const title = type ? m.label.replace(/ \((Age-adjusted|Crude) prevalence\)$/i, "") : m.label;
    const source = survey ? "CDC PLACES" : m.dataset_title;
    const quantity = !row ? "" : row.suppressed ? "Suppressed" : row.value == null ? "Not reported"
      : scale.unit ? format(row.value) : "";
    if (quantity) notices.set(m.dataset_title, m.notice || m.citation || "");
    const href = detailUrl("measure", m.id, question, m.searchPeriod);
    return `<div class="answer-line">
      <a href="${html(href)}" aria-label="${html([m.label, m.dataset_title, time].join(" · "))}">${html(title)}</a>
      ${quantity ? `<strong>${html(quantity)}</strong>` : ""}
      <span class="answer-context">${html([qualifier, type, time].filter(Boolean).join(" · "))}</span>
      <span class="answer-publisher">${html(source)}</span>
    </div>`;
  }
  for (const group of groups.values()) {
    const [latest, ...earlier] = group.sort((a, b) => (placesReleases[b.dataset_id] ?? "").localeCompare(placesReleases[a.dataset_id] ?? ""));
    if (!latest) continue;
    const heading = latest.geo_types.map((g) => geoLabels[g] ?? g).join(" and ") + " measures";
    const list = sections.get(heading) ?? [];
    list.push(`<li>${entry(latest)}${earlier.length ? `<details><summary>Earlier ${earlier.length === 1 ? "release" : "releases"}</summary>${earlier.map(entry).join("")}</details>` : ""}</li>`);
    sections.set(heading, list);
  }
  const sources = notices.size ? `<details class="answer-sources"><summary>Sources for these values</summary>${[...notices].map(([title, credit]) =>
    `<p class="data-source"><strong>${html(title)}</strong> ${html(credit)}</p>`).join("")}</details>` : "";
  return `<div id="measure-results">${[...sections].map(([heading, list]) =>
    `<section class="record-section"><h2>${html(heading)}</h2><ul class="plain-list answer-list">${list.join("")}</ul></section>`).join("")}
    ${pager}${sources}</div>`;
}

function noMatches(question: Question, research: string, original: string, nav: DirectoryNav) {
  const profiles = !nav.publications ? "" : question.counties.map((county) =>
    `<a href="/discover/county/${html(county.name.toLowerCase())}">View the ${html(county.name)} County profile</a>`).join(" · ");
  const examples = ["Diabetes in Camden County", nav.studies ? "Clinical trials about asthma" : "Health centers in Philadelphia"];
  return `<section class="record-section answer-empty"><h2>No matching measures or site maps</h2>
    <p><a href="#directory-search">Edit search</a>${profiles ? " · " + profiles : ""}</p>
    <p>Try ${examples.map((q) => `<a href="${path}?${new URLSearchParams({ q })}">${html(q)}</a>`).join(" or ")}.</p>
    <p>${research} or ${original}.</p></section>`;
}

function hits(title: string, rows: Hit[]) {
  if (!rows.length) return "";
  return `<section class="record-section"><h2>${title}</h2><ul class="plain-list data-measures">${rows.map((row) =>
    `<li><a href="${html(row.href)}">${html(row.title)}</a>${row.source ? `<br><span class="muted">${html(row.source)}</span>` : ""}</li>`).join("")}</ul></section>`;
}

// Keep a state or county code attached to its name before making any local links,
// including filtered research redirects. Distinguish ordinary words like "in".
const states = /^(?:alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|district of columbia|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new (?:hampshire|jersey|mexico|york)|north (?:carolina|dakota)|ohio|oklahoma|oregon|pennsylvania|rhode island|south (?:carolina|dakota)|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|puerto rico|al|ak|az|ar|ca|co|ct|de|dc|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|pr)\b/i;
// Require a comma or "County" for abbreviations, so "CT Philadelphia" can remain a medical query.
// A local prefix belongs to the location and must not become a full-text search term.
const countyNames = counties.map(c => c.name).join("|");
const countyPrefix = new RegExp("\\b(" + states.source.slice(1) + ")(?:['’]s)?[^\\p{L}\\p{N}]+(" +
  countyNames + ")\\b(\\s+county\\b)?", "giu");
const precedingCounty = new RegExp("\\b(?:" + countyNames + ")(?:\\s+county)?[\\s,]+$", "i");
function searchIntent(query: string) {
  let conflict = false;
  const normalized = query.normalize("NFKC");
  const located = normalized.replace(countyPrefix, (phrase, state: string, name: string, qualifier: string | undefined, offset: number) => {
    if ((state.length === 2 && !qualifier && !phrase.includes(",")) || /^(in|or|me|hi|ok|id)$/i.test(state)) return phrase;
    // "Philadelphia, PA, Camden County, NJ" uses suffixes. A comma before
    // the state alone starts the next place in "PA Bucks County, PA Delaware County".
    const before = normalized.slice(0, offset);
    if (precedingCounty.test(before) && (!/,\s*$/.test(before) || phrase.includes(","))) return phrase;
    if (/^delaware\s*,/i.test(phrase)) return phrase;
    const county = counties.find(c => c.name.toLowerCase() === name.toLowerCase())!;
    const local = county.state === "PA" ? /^(pa|pennsylvania)$/i : /^(nj|new jersey)$/i;
    if (!local.test(state)) conflict = true;
    return county.name + (qualifier ?? "");
  });
  // Only the contiguous facility wording is an alias. A comma before VA, an
  // explicit county or "in VA" keeps the ordinary state interpretation.
  const vaWait = /^(?:philadelphia|philly)\s+va(?:\s+(?:hospital|medical center))?\s+wait times?(?:\s+(?:today|(?:right )?now))?\??$/i.test(located);
  const facility = "Philadelphia VA Medical Center";
  const text = vaWait ? facility : located.replace(/\b(?:philadelphia|philly)\s+va\s+(?:hospital|medical center)\b/gi, facility)
    .replace(/\bPhiladelphia VA Medical Center\s*,\s*(.+)$/i, (phrase, tail: string) => {
      const state = states.exec(tail)?.[0];
      if (!state || /^(in|or|me|hi|ok|id)$/i.test(state) || /^delaware\s+(?:county|valley)\b/i.test(tail)) return phrase;
      if (!/^(pa|pennsylvania)$/i.test(state)) conflict = true;
      return facility + tail.slice(state.length);
    });
  return { conflict, text, vaWait };
}

function conflictingLocation(query: string, question: Question) {
  // A second Philadelphia mention may carry its own county, state or FIPS.
  const text = query.replace(/\bPhiladelphia VA Medical Center\b/gi, "VAMC").replace(/[^\p{L}\p{N}]+/gu, " ");
  return question.counties.some(({ name, fips }) => {
    const county = new RegExp(`\\b${name}(?: county)?\\b`, "gi");
    for (const hit of text.matchAll(county)) {
      const tail = text.slice(hit.index + hit[0].length).trim();
      const suffix = tail.replace(/^in (?=\w)/i, "");
      const state = /^delaware county\b/i.test(suffix) ? undefined : states.exec(suffix)?.[0];
      const connector = state && /^(or|in)$/i.test(state) && question.counties.some(c =>
        suffix.toLowerCase().startsWith(state.toLowerCase() + " " + c.name.toLowerCase()));
      if (state && !connector && !/^(in|or|me|hi|ok|id)$/.test(state) &&
          !(fips.startsWith("42") ? /^(pa|pennsylvania)$/i : /^(nj|new jersey)$/i).test(state)) return true;
      // Five digits alone might be a ZIP code. Only a labeled FIPS identifies a county.
      const code = /^fips (\d{5})\b/i.exec(suffix.slice(state?.length ?? 0).trim())?.[1]
        ?? /\bfips (\d{5}) $/i.exec(text.slice(0, hit.index))?.[1];
      if (code && code !== fips) return true;
    }
    return false;
  });
}

/** Interpret one bounded reader question and open the same public charts, maps and filtered research pages as browsing. */
export async function serveDirectorySearch(request: Request, db: CommonsDb | undefined, origin: string, nonce: string | undefined, nav: DirectoryNav, assetVersion?: string) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  const params = new URL(request.url).searchParams;
  const query = (params.get("q") ?? "").trim();
  const invalid = query.length > 200 || params.getAll("q").length > 1;
  const intent = searchIntent(invalid ? "" : query);
  const question = interpretQuestion(intent.text, nav);
  const form = `<form class="entity-head question-search" role="search" action="${path}" method="get">${searchInput(invalid ? "" : query, "Search data and research")}</form>`;
  const page = (body: string, status = 200) => {
    const rendered = request.method === "HEAD" ? null : renderDirectoryPage({
      kind: "research", path, stylesheets: ["desk-answers.css"], robots: "noindex, follow", title: "Search data and research", summary: "Search regional data and the healthcare research directory.",
      content: `<article class="frame page data-page question-results"><h1 class="sr-only">Search data and research</h1>${form}${body}</article>`,
    }, noProjects, origin, nonce, nav, assetVersion);
    return new Response(rendered, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
  };
  if (invalid) return page("<p>Enter one search of up to 200 characters.</p>", 400);
  if (!query) return page(`<p>Search by topic, institution or county, or <a href="${browsePath}">browse the research directory</a>.</p>`);

  const literal = `${browsePath}?${new URLSearchParams({ q: query })}`;
  const original = `<a href="${html(literal)}">Search the original wording</a>`;
  if (nav.commons && !question.explicitKind) {
    const published = publishedShortcuts(query, !!nav.publications);
    if (published.length) return page(hits("Data Commons", published) + `<p>${original}</p>`);
  }
  if (intent.conflict || conflictingLocation(intent.text, question)) return page(`<p>Those location details do not match a county in the nine-county Delaware Valley. ${original}.</p>`);
  const closed = question.unavailable.length ? `<p>Unavailable in this directory: ${html(question.unavailable.join(", "))}.</p>` : "";
  if (question.alternatives.length) return page(`${closed}${hits("Research listings", question.alternatives.map((r) => ({ ...r, source: "" })))}<p>${original}</p>`);
  if (closed) return page(`${closed}<p><a href="${html(question.researchPath)}">Search available research</a></p><p>${original}</p>`);

  // Explicit requests for papers, trials, datasets and software keep their directory filters.
  if (!nav.commons || !db || question.explicitKind) return redirect(question.researchPath);
  const researchLinks = `<section class="record-section"><h2>Research listings</h2><p><a href="${html(question.researchPath)}">Search the research directory</a>${question.researchPath !== literal ? " · " + original : ""}</p></section>`;
  let suggested = "", warning = "";
  try {
    suggested = hits("Data Commons", await shortcuts(db, intent.text, !!nav.publications));
    if (suggested && intent.vaWait) suggested += "<p>The hospital profile does not report current wait times.</p>";
  } catch {
    // An unavailable hospital roster must not hide the existing measures or research paths.
    warning = "<p>Hospital search is temporarily unavailable.</p>";
  }
  if (!suggested && requestsPriceFile(intent.text)) {
    suggested = `<section class="record-section"><h2>Hospital price files</h2>
      ${warning || "<p>We couldn’t verify a specific local file for that wording.</p>"}
      <p><a href="${commonsPath}?view=prices">Search all nine counties by hospital or campus name</a>. A file can cover several locations.</p></section>`;
    warning = "";
  }
  if (question.researchFirst || !question.terms.length || question.terms.length > 8)
    return suggested ? page(suggested + researchLinks) : redirect(question.researchPath);

  const measurePage = Math.max(1, Math.min(maxPage, Number.parseInt(params.get("page") ?? "", 10) || 1));
  const offset = (measurePage - 1) * pageSize;
  let sites: Hit[], measures: Measures, snapshots: Map<string, Snapshot>, total: number;
  try {
    const [found, lists] = await Promise.all([
      findMeasures(db, { q: question.text, size: pageSize, from: offset, counties: question.counties.map((c) => c.fips), period: question.period, rankLabel: true }),
      question.period ? [] : matchingSites(db, question),
    ]);
    measures = found.measures;
    snapshots = await countySnapshots(db, question, measures);
    sites = lists;
    total = found.total;
  } catch {
    return page(suggested + "<p>Measure and map search is temporarily unavailable.</p>" + researchLinks);
  }
  const pageUrl = (index: number) => {
    const selection = new URLSearchParams({ q: query });
    if (index > 1) selection.set("page", String(index));
    return html(`${path}?${selection}#measure-results`);
  };
  const lastPage = Math.min(maxPage, Math.ceil(total / pageSize));
  if (measurePage > Math.max(1, lastPage)) return redirect(`${path}?${new URLSearchParams({ q: query })}`);
  const pager = lastPage > 1 ? `<nav class="data-pager" aria-label="Measure results pages">
    ${measurePage > 1 ? `<a href="${pageUrl(measurePage - 1)}">Previous measures</a> · ` : ""}Page ${measurePage} of ${lastPage}
    ${measurePage < lastPage ? ` · <a href="${pageUrl(measurePage + 1)}">Next measures</a>` : ""}</nav>` : "";
  const research = `<a href="${html(question.researchPath)}">Search the research directory for “${html([question.text, ...question.counties.map((c) => c.name + " County"), question.period].filter(Boolean).join(" · "))}”</a>`;
  const browseFinances = /\b(?:finances?|financials?|filings?|revenue|990)\b/.test(question.text) && /\b(?:hospitals?|irs|990)\b/.test(question.text)
    ? `<p><a href="${commonsPath}?view=finances">Browse hospital finances for all counties and fiscal years</a></p>` : "";
  if (!sites.length && !measures.length && !browseFinances) {
    if (suggested) return page(suggested + researchLinks);
    if (question.researchPath === literal) return redirect(literal);
    return page(warning + noMatches(question, research, original, nav));
  }
  const place = question.counties.map((c) => c.name).join(" and ");
  const coverage = [place && (place + (question.counties.length === 1 ? " County" : " counties")), question.period].filter(Boolean).join(" · ");
  return page(`${suggested}${warning}${coverage && (sites.length || measures.length) ? `<p class="muted">Showing data for ${html(coverage)}</p>` : ""}
    ${hits("Service site maps", sites)}${measureResults(measures, snapshots, question, pager)}${browseFinances}
    <section class="record-section"><h2>Research listings</h2><p>${research}</p>
    ${query.toLowerCase() !== question.text && question.researchPath !== literal ? `<p>${original}</p>` : ""}</section>`);
}
