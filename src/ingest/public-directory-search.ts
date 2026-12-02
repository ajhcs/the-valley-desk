import { commonsPath, findMeasures, type CommonsDb } from "../data/commons";
import { browsePath, directoryCatalog } from "./public-directory-data";
import { renderDirectoryPage, type DirectoryNav } from "./public-directory-page";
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

function detailUrl(field: string, value: string, question: Question) {
  const params = new URLSearchParams([[field, value]]);
  if (field === "measure" && question.period) params.set("period", question.period);
  for (const county of question.counties) params.append("county", county.name);
  return `${commonsPath}?${params}`;
}

const redirect = (location: string) => new Response(null, {
  status: 302, headers: { location, "cache-control": "no-store", "x-robots-tag": "noindex" },
});

function hits(title: string, rows: Hit[], after = "") {
  if (!rows.length) return "";
  return `<section class="record-section"${title === "Measures" ? ' id="measure-results"' : ""}><h2>${title}</h2><ul class="plain-list data-measures">${rows.map((row) =>
    `<li><a href="${html(row.href)}">${html(row.title)}</a>${row.source ? `<br><span class="muted">${html(row.source)}</span>` : ""}</li>`).join("")}</ul>${after}</section>`;
}

/** Interpret one bounded reader question and open the same public charts, maps and filtered research pages as browsing. */
export async function serveDirectorySearch(request: Request, db: CommonsDb | undefined, origin: string, nonce: string | undefined, nav: DirectoryNav, assetVersion?: string) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  const params = new URL(request.url).searchParams;
  const query = (params.get("q") ?? "").trim();
  const invalid = query.length > 200 || params.getAll("q").length > 1;
  const question = interpretQuestion(invalid ? "" : query, nav);
  const form = `<form class="entity-head question-search" role="search" action="${path}" method="get">${searchInput(invalid ? "" : query, "Ask about a topic or place", { label: "Your question", buttonText: "Search" })}</form>`;
  const page = (body: string, status = 200) => {
    const rendered = request.method === "HEAD" ? null : renderDirectoryPage({
      kind: "research", path, robots: "noindex, follow", title: "Search data and research", summary: "Search regional data and the healthcare research directory.",
      content: `<article class="frame page data-page question-results"><h1>Search data and research</h1>${form}${body}</article>`,
    }, directoryCatalog, origin, nonce, nav, assetVersion);
    return new Response(rendered, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
  };
  if (invalid) return page("<p>Enter one search of up to 200 characters.</p>", 400);
  if (!query) return page(`<p>Search by topic, institution or county, or <a href="${browsePath}">browse the research directory</a>.</p>`);

  const literal = `${browsePath}?${new URLSearchParams({ q: query })}`;
  const original = `<a href="${html(literal)}">Search the original wording</a>`;
  const closed = question.unavailable.length ? `<p>Unavailable in this directory: ${html(question.unavailable.join(", "))}.</p>` : "";
  if (question.alternatives.length) return page(`${closed}${hits("Research listings", question.alternatives.map((r) => ({ ...r, source: "" })))}<p>${original}</p>`);
  if (closed) return page(`${closed}<p><a href="${html(question.researchPath)}">Search available research</a></p><p>${original}</p>`);

  // An explicit research kind or institution goes straight to the normal directory results.
  // Its own handler enforces visibility, removals, and the current data revision.
  if (question.researchFirst || !nav.commons || !db || !question.terms.length || question.terms.length > 8) return redirect(question.researchPath);
  const measurePage = Math.max(1, Math.min(maxPage, Number.parseInt(params.get("page") ?? "", 10) || 1));
  const offset = (measurePage - 1) * pageSize;
  let sites: Hit[], measures: Hit[], total: number;
  try {
    const [found, lists] = await Promise.all([
      findMeasures(db, { q: question.text, size: pageSize, from: offset, counties: question.counties.map((c) => c.fips), period: question.period, rankLabel: true }),
      question.period ? [] : matchingSites(db, question),
    ]);
    measures = found.measures.map((m) => ({ title: m.label, source: m.dataset_title, href: detailUrl("measure", m.id, question) }));
    sites = lists;
    total = found.total;
  } catch {
    return page(`<p>Data Commons search is temporarily unavailable. <a href="${html(question.researchPath)}">Search the research directory</a>.</p>`);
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
    if (question.researchPath === literal) return redirect(literal);
    return page(`<p>No matching measures or site maps. ${research} or ${original}.</p>`);
  }
  const place = question.counties.map((c) => c.name).join(" and ");
  const coverage = [place && (place + (question.counties.length === 1 ? " County" : " counties")), question.period].filter(Boolean).join(" · ");
  return page(`${coverage && (sites.length || measures.length) ? `<p class="muted">Showing data for ${html(coverage)}</p>` : ""}
    ${hits("Service site maps", sites)}${hits("Measures", measures, pager)}${browseFinances}
    <section class="record-section"><h2>Research listings</h2><p>${research}</p>
    ${query.toLowerCase() !== question.text && question.researchPath !== literal ? `<p>${original}</p>` : ""}</section>`);
}
