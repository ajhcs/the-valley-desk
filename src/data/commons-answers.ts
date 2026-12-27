import { answerTables, tableIndex } from "./answer-tables";
import { editionJson } from "./commons-editions";
import { overdoseAnswer } from "./overdose-answers";
import { povertyAnswer } from "./poverty-insurance-answer";
import edition from "../../scripts/regional-data/answers/county-coverage/2025/edition.json" with { type: "json" };
import { noProjects } from "../ingest/public-directory-data";
import { renderDirectoryPage, type DirectoryNav } from "../ingest/public-directory-page";
import { html } from "../ingest/public-directory-ui";
import { commonsNavigation } from "./commons-nav";

const index = "/discover/data/answers";
const current = index + "/county-coverage";
const permanent = current + "/2025";
const files = "/data-answers/county-coverage/2025/";
const title = "Which CDC PLACES indicators cover all nine counties?";
const summary = "Five of 40 indicators in the 2025 county release have both crude and age-adjusted estimates across the Delaware Valley. All five use the 2022 survey.";
const source = "https://data.cdc.gov/d/swc5-untb";
const tables = answerTables({
  grid: "Full grid", coverage: "Coverage by indicator",
  observations: "Reported rows with source links", sleep: "Short sleep",
});
const formats = [
  ["places.xlsx", "Workbook", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["places.sqlite", "SQLite", "application/vnd.sqlite3"],
  ["places.parquet", "Grid with source links · Parquet", "application/vnd.apache.parquet"],
] as const;
const download = (name: string, label: string) => `<a download href="${files}${name}">${label}</a>`;
const forms = { AgeAdjPrv: "Age-adjusted", CrdPrv: "Crude" };
const complete = edition.indicators.filter(i => i.AgeAdjPrv.values.every(Boolean) && i.CrdPrv.values.every(Boolean));
const link = (indicator: string, form: string, county: string) =>
  html(permanent + "?" + new URLSearchParams({ indicator, form, county })) + "#estimate";

function coverage(params: URLSearchParams) {
  const item = edition.indicators.find(i => i.code === (params.get("indicator") ?? "SLEEP"));
  const county = edition.counties.find(c => c.fips === (params.get("county") ?? "42017"));
  const form = params.get("form") ?? "AgeAdjPrv";
  if (!item || !county || (form !== "AgeAdjPrv" && form !== "CrdPrv") ||
      ["county", "indicator", "form"].some(key => params.getAll(key).length > 1)) return null;
  const series = item[form];
  const year = String(item.year);
  const option = (key: string, label: string, active: string) =>
    `<option value="${html(key)}"${active === key ? " selected" : ""}>${html(label)}</option>`;
  const cdc = "https://data.cdc.gov/resource/swc5-untb.json?" + new URLSearchParams({
    locationid: county.fips, measureid: item.code, datavaluetypeid: form, year,
  });
  const trace = "/api/data/v1/provenance?" + new URLSearchParams({
    measure_id: series.id, geo_id: "county:" + county.fips, period: year, release: edition.release,
  });
  const selected = series.values[edition.counties.indexOf(county)];
  const pct = (x: number) => x.toFixed(1) + "%";
  const interval = (values: number[]) => `${pct(values[1]!)}–${pct(values[2]!)}`;
  const rows = edition.counties.map((c, n) => {
    const values = series.values[n];
    const range = values ? `<svg viewBox="0 0 104 8" aria-hidden="true">
      <path d="M2 4H102" stroke="var(--line)"/>
      <path d="M${2 + values[1]!} 4H${2 + values[2]!}" stroke="currentColor" stroke-width="1.5"/>
      <circle cx="${2 + values[0]!}" cy="4" r="2" fill="currentColor"/></svg>` : "";
    return `<tr${c === county ? ' class="answer-selected"' : ""}><th scope="row"><a href="${link(item.code, form, c.fips)}">${c.name}, ${c.state}</a></th>
      <td class="answer-range">${range}</td>${values ? `<td>${pct(values[0]!)}</td><td>${interval(values)}</td>` : '<td colspan="2">Unavailable</td>'}</tr>`;
  }).join("");
  return `<nav class="answer-links"><a href="${index}">All answers</a><a href="#downloads">Downloads</a><a href="#source">Sources</a></nav>
    <h1>${title}</h1>
    <p class="lede"><strong>Five of 40 indicators</strong> have both crude and age-adjusted estimates in all nine counties. All five use the 2022 survey. The other 35 use the 2023 survey and cover only the four New Jersey counties in this region.</p>
    <p>CDC PLACES · <a href="${permanent}">2025 edition</a> · Checked December 25, 2026</p>
    <ul class="answer-list">${complete.map(i => `<li><a href="${link(i.code, form, county.fips)}">${html(i.label)}</a></li>`).join("")}</ul>
    <section id="estimate"><h2>Look up a county</h2>
    <form class="answer-lookup" method="get" action="${permanent}#estimate">
      <label>Indicator<select name="indicator">${edition.indicators.map(i => option(i.code, i.label, item.code)).join("")}</select></label>
      <label>County<select name="county">${edition.counties.map(c => option(c.fips, c.name + ", " + c.state, county.fips)).join("")}</select></label>
      <label>Prevalence<select name="form">${Object.entries(forms).map(([id, label]) => option(id, label, form)).join("")}</select></label>
      <button class="button primary" type="submit">Show estimate</button>
    </form>
    <h3>${html(item.label)} · ${county.name}, ${county.state}</h3>
    <p>${forms[form]} · ${year} survey · County FIPS ${county.fips}</p>
    ${selected ? `<p class="answer-value"><strong>${pct(selected[0]!)}</strong> 95% confidence interval ${interval(selected)}</p>
      <nav class="answer-links"><a href="${html(cdc)}">CDC observation</a><a href="${html(trace)}">Desk release record</a></nav>`
    : `<p class="answer-value"><strong>Unavailable</strong> CDC provided no Pennsylvania estimate for this 2023 indicator in the 2025 release. Leave the estimate and interval blank.</p>
      <a href="${edition.release_notes}">CDC release notes</a>`}
    <p><a href="${link(item.code, form, county.fips)}">Permanent link to this selection</a></p>
    ${item.code === "SLEEP" ? '<p><a href="https://www.cdc.gov/places/measure-definitions/health-risk-behaviors.html">Short sleep</a> means usually sleeping less than seven hours per 24 hours among adults aged 18 or older.</p>' : ""}
    <p>Try <a href="${link("SLEEP", "AgeAdjPrv", "42017")}">Bucks short sleep</a> and <a href="${link("DIABETES", "AgeAdjPrv", "42017")}">Bucks diabetes</a>.</p>
    <div class="table-scroll"><table class="data-table"><caption>${html(item.label)} · ${forms[form]} modeled prevalence · ${year} survey</caption>
      <thead><tr><th scope="col">County</th><th scope="col" class="answer-range">0–100%</th><th scope="col">Estimate</th><th scope="col">95% interval</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p>Crude estimates reflect each county’s age mix. Age adjustment standardizes that mix. Keep the two forms separate. Adjusted rates cannot give head counts. <a href="https://www.cdc.gov/places/faqs/index.html">CDC cautions against using PLACES to track local change over time.</a></p></section>
    <section id="downloads"><h2>Download the evidence</h2>
      <p>The grid covers 40 indicators × two forms × nine counties. It keeps 370 reported estimates and 350 unavailable combinations. Percentages are already on a 0 to 100 scale. Keep county codes as text.</p>
      ${tables.downloads(files)}
      <nav class="answer-links">${formats.map(([name, label]) => download(name, label)).join("")}</nav>
      <details class="methods"><summary>Repeat the calculation</summary>
      <p>Count a county only when both forms have a reported estimate for the same indicator and survey year. Keep indicators with nine such counties. The survey is the Behavioral Risk Factor Surveillance System (BRFSS).</p>
      <p>${download("query.sql","SQLite queries")} · ${download("duck.sql","DuckDB queries for Parquet")} · ${download("reproduce.zip","Source snapshots, R and Python checks, and data (ZIP)")} · ${download("SHA256SUMS.txt","Original release checksums")}</p></details>
    </section>
    <section id="source"><h2>Sources and corrections</h2>
      <p><a href="${source}">${html(edition.citation)}</a> Public domain. <a href="${edition.release_notes}">CDC release notes</a>.</p>
      <p>${html(edition.notice)}</p>
      <p>Desk release loaded December 21, 2026 · <code>${html(edition.release)}</code> · ${download("answer.json","Source record and capture dates")}</p>
      <p>Corrections · None recorded for this edition.</p>
    </section>`;
}

export type DataAnswer = {
  keywords: string; table: string;
  evidence: { edition: string; keywords?: string; summary: string; scope: string; source: { name: string; url: string }; files: readonly string[] }[];
  current: string; permanent: string; title: string; summary: string; editionLabel: string;
  matches(path: string): boolean;
  render(url: URL): { content: string; canonical: string; schema?: Record<string, unknown>; status?: number; title?: string; summary?: string } | null;
};

const placesAnswer: DataAnswer = {
  table: "grid.csv",
  keywords: ["county estimates survey coverage age adjusted crude",
    ...edition.counties.map(c => [c.fips, c.name, c.state].join(" "))].join(" "),
  current, permanent, title, summary, editionLabel: "2025 edition",
  evidence: [{ edition: "2025", summary, scope: "Nine counties, 40 CDC PLACES indicators, two forms. Pennsylvania has no 2023 estimates in this release.",
    source: { name: "CDC PLACES, 2025 county release", url: source }, files: ["answer.json", "grid.csv", "places.sqlite", "places.parquet", "places.xlsx", "observations.csv", "coverage.csv", "sleep.csv", "query.sql", "duck.sql", "schema.sql", "reproduce.zip", "SHA256SUMS.txt", ...tables.additional] }],
  matches: path => path === current || path === permanent,
  render(url) {
    const content = coverage(url.searchParams);
    if (!content) return null;
    const { origin } = url;
    const schema = {
      "@type": "Dataset", "@id": origin + permanent + "#dataset", name: "CDC PLACES 2025 coverage in nine Delaware Valley counties",
      description: summary, url: origin + permanent, identifier: edition.release, version: "2025",
      creator: { "@type": "Organization", name: "The Valley Desk" }, isAccessibleForFree: true,
      isBasedOn: source, citation: edition.citation, temporalCoverage: "2022/2023",
      spatialCoverage: edition.counties.map(c => ({ "@type": "Place", name: c.name + " County, " + c.state, identifier: c.fips })),
      distribution: [...tables.formats, ...formats].map(([name, label, encodingFormat]) => ({ "@type": "DataDownload", name: label, encodingFormat, contentUrl: origin + files + name })),
    };
    return { content, canonical: permanent, schema };
  },
};

export const answers: DataAnswer[] = [placesAnswer, povertyAnswer, overdoseAnswer];

export function serveDataAnswer(request: Request, origin: string, nonce: string | undefined, nav: DirectoryNav, assetVersion?: string): Response {
  if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  const url = new URL(request.url);
  url.protocol = new URL(origin).protocol;
  url.host = new URL(origin).host;
  const path = url.pathname.replace(/\/$/, "");
  const list = path === index;
  const answer = answers.find(entry => entry.matches(path));
  const result = answer?.render(url);
  const indexTitle = "Research questions";
  const indexContent = list ? `<h1>${indexTitle}</h1><p>Choose an answer to inspect the calculation, cite a dated edition or download the data. <a href="/api/data/v1/answers">All editions as JSON</a> · <a href="/data-answers/${tableIndex}">CSV, JSON and Parquet catalog</a></p>${answers.map(a =>
    `<section><h2><a href="${a.current}">${html(a.title)}</a></h2><p class="lede">${html(a.summary)}</p>
      <a href="${a.permanent}">${html(a.editionLabel)} and evidence</a></section>`).join("")}` : "";
  const status = list ? 200 : result?.status ?? (result ? 200 : answer ? 400 : 404);
  const heading = list ? indexTitle : result ? result.title ?? answer!.title : answer ? "Check the selected filters" : "Answer not found";
  const summaryText = list ? "Explore regional research questions and download the evidence behind each answer." : result?.summary ?? answer?.summary ?? heading;
  const content = list ? indexContent : result?.content;
  const page = renderDirectoryPage({
    kind: "research", title: heading, path, canonical: result?.canonical ?? answer?.permanent ?? index, summary: summaryText,
    robots: status !== 200 || url.search ? "noindex, follow" : undefined, schema: result?.schema, stylesheets: ["commons.css", "commons-answers.css"],
    content: `<article class="frame page data-page">${commonsNavigation("answers")}<div class="data-answer">${content ?? `<h1>${heading}</h1><a href="${answer?.permanent ?? index}">Return to data answers</a>`}</div></article>`,
  }, noProjects, origin, nonce, { ...nav, at: url.pathname + url.search }, assetVersion);
  return new Response(request.method === "HEAD" ? null : page, { status, headers: {
    "content-type": "text/html; charset=utf-8", "cache-control": status === 200 ? "public, max-age=300" : "no-store",
  } });
}

export const answerSitemap = [index, ...answers.flatMap(a => a.evidence.map(e => a.current + "/" + e.edition))];

const base = "/api/data/v1/answers";

export function publication(a: DataAnswer, e: DataAnswer["evidence"][number], origin: string) {
  const id = a.current.slice(index.length + 1);
  const part = id + "/" + e.edition;
  return {
    question: a.title, answer: e.summary, id, edition: e.edition, scope: e.scope, source: e.source,
    url: origin + index + "/" + part, api: origin + base + "/" + part,
    files: e.files.map(f => ({ name: f, url: origin + "/data-answers/" + part + "/" + f })),
  };
}

// These tables have dated evidence files of their own. They are not observation
// datasets. Keep them out of dataset totals, filters and paginated row streams.
type Evidence = DataAnswer["evidence"][number];
const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const termsOf = (text: string) => {
  const tokens = new Set(words(text));
  const searchable = [...tokens].join(" ");
  // Keep partial word matches for names, but use exact years, codes and state abbreviations.
  return (term: string) => tokens.has(term) || (/^[a-z]{3,}$/.test(term) && searchable.includes(term));
};

// A release year is different from a survey year. Keep the indicator tied to
// its survey year even when a county has no estimate for it in that release.
const indicators = edition.indicators.map(i => ({ year: String(i.year), terms: termsOf(i.code + " " + i.label) }));
const surveyYears = new Set(indicators.map(i => i.year));
const answerIndex = new Map<Evidence, ReturnType<typeof termsOf>>();
for (const a of answers) for (const e of a.evidence) {
  answerIndex.set(e, termsOf([a.current.split("/").at(-1), a.title, a.keywords, e.keywords,
    e.edition, e.source.name, e.summary, e.scope].join(" ")));
}

export function answerMatcher(q: string) {
  const terms = words(q);
  return (e: Evidence) => {
    if (!terms.length) return false;
    const common = answerIndex.get(e)!;
    const extra = terms.filter(term => !common(term));
    if (!extra.length) return true;
    if (!placesAnswer.evidence.includes(e)) return false;
    const years = terms.filter(term => surveyYears.has(term));
    return indicators.some(i => years.every(y => y === i.year) && extra.every(i.terms));
  };
}

export function relatedAnswers(q: string | null | undefined, origin: string) {
  if (!q?.trim() || q.length > 200) return {};
  const matches = answerMatcher(q);
  const related_editions = answers.flatMap(a => {
    const e = a.evidence.at(-1)!;
    if (!matches(e)) return [];
    const { id, edition, question, scope, url, api, files } = publication(a, e, origin);
    const table = files.find(f => f.name === a.table)!;
    return [{ id, edition, question, scope, url, api, table }];
  }).slice(0, 3);
  return related_editions.length ? { related_editions } : {};
}

export function answerApi(request: Request, origin: string) {
  const url = new URL(request.url), path = url.pathname.replace(/\/$/, "");
  const slug = path.slice(base.length + 1).split("/")[0];
  const answer = answers.find(a => a.current === index + "/" + slug);
  if (path === base) {
    const q = url.searchParams.get("q")?.trim() ?? "";
    if (url.searchParams.size && (url.searchParams.size !== 1 || q.length > 160 || !words(q).length)) {
      return editionJson(request, { error: "invalid_query", message: "Use one q with a search term of up to 160 characters." }, 400);
    }
    const matches = answerMatcher(q);
    const found = q ? answers.filter(a => a.evidence.some(matches)) : answers;
    return editionJson(request, {
      name: "The Valley Desk research questions", url: origin + index,
      questions: found.map(a => ({ id: a.current.slice(index.length + 1), question: a.title, url: origin + a.current,
        latest: origin + base + a.permanent.slice(index.length), editions: a.evidence.map(e => publication(a, e, origin)) })),
    });
  }
  if (answer) {
    if (!url.search) {
      const direct = path === base + "/" + slug ? answer.evidence.at(-1) : answer.evidence.find(e => path === base + "/" + slug + "/" + e.edition);
      return direct ? editionJson(request, publication(answer, direct, origin)) : editionJson(request, { error: "not_found", catalog: origin + base }, 404);
    }
    const readerPath = index + path.slice(base.length);
    const result = answer.render(new URL(readerPath + url.search, origin));
    const evidence = answer.evidence.find(e => answer.current + "/" + e.edition === result?.canonical);
    if (!answer.matches(readerPath)) return editionJson(request, { error: "not_found" }, 404);
    if (url.search && (slug !== "overdoses" || !url.searchParams.has("as_of"))) {
      return editionJson(request, { error: "invalid_query", message: "Choose a dated edition. Only the overdose series supports as_of." }, 400);
    }
    if (!result || (result.status && result.status !== 200)) return editionJson(request,
      { error: result?.status === 404 ? "no_edition" : "invalid_query", catalog: origin + base }, result?.status ?? 400);
    if (evidence) return editionJson(request, publication(answer, evidence, origin));
  }
  return editionJson(request, { error: "not_found", catalog: origin + base }, 404);
}
