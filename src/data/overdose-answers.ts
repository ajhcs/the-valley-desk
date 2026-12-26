import editions from "../../scripts/regional-data/answers/overdoses/editions.json" with { type: "json" };
import type { DataAnswer } from "./commons-answers";
import { html } from "../ingest/public-directory-ui";

const current = "/discover/data/answers/overdoses";
const latest = editions.at(-1)!;
const pathFor = (day: string) => current + "/" + day;
const permanent = pathFor(latest.evidence_through);
const title = latest.question;
const date = (day: string) => new Date(day + "T00:00:00Z").toLocaleDateString("en-US", {
  year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
});
const valid = (day: string) => /^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day)) &&
  new Date(day).toISOString().startsWith(day);

function lookup(day: string) {
  return `<form class="answer-lookup" action="${current}" method="get">
    <label>Evidence available by<input type="date" required name="as_of" value="${day}"></label>
    <button type="submit" class="button secondary">Find edition</button></form>
    <nav class="answer-links" aria-label="Dated answers">${editions.map(e =>
      `<a href="${pathFor(e.evidence_through)}">${date(e.evidence_through)}</a>`).join("")}</nav>`;
}

export const overdoseAnswer: DataAnswer = {
  evidence: editions.map(e => ({
    edition: e.evidence_through, summary: e.answer, scope: e.population + ". " + e.limits,
    source: { name: e.sources.at(-1)!.publisher, url: e.sources.at(-1)!.url }, files: ["answer.json", "counts.csv"],
  })),
  current, permanent, title, summary: latest.answer, editionLabel: date(latest.evidence_through),
  matches: path => path === current || editions.some(e => path === pathFor(e.evidence_through)),
  render(url) {
    const path = url.pathname.replace(/\/$/, "");
    const filters = url.searchParams;
    const dated = editions.find(e => pathFor(e.evidence_through) === path);
    const cutoff = filters.get("as_of") ?? dated?.evidence_through ?? latest.evidence_through;
    if (filters.size && (dated || filters.size !== 1 || !filters.has("as_of") || !valid(cutoff))) {
      return { status: 400, canonical: dated ? path : current, title: "Check the evidence date",
        summary: "Choose a single calendar date to look up a dated answer.",
        content: `<h1>Check the evidence date</h1><p>Choose one calendar date. Each dated page has a fixed evidence cutoff.</p>${lookup("")}` };
    }
    const edition = editions.filter(e => e.evidence_through <= cutoff).at(-1);
    if (!edition) {
      const summary = "No edition in this collection covers the requested date.";
      return { status: 404, canonical: current, title, summary, content:
        `<h1>${title}</h1><p class="lede">${summary}</p><p>Our first edition uses evidence through ${date(editions[0]!.evidence_through)}.</p>${lookup(cutoff)}` };
    }
    const day = edition.evidence_through;
    const canonical = pathFor(day);
    const base = "/data-answers/overdoses/" + day + "/";
    const summary = edition.answer;
    const rows = edition.rows.map(row => {
      const change = row.change_count === null ? (row.count === null ? "Preliminary decline. Size unknown." : "First year shown")
        : `${row.change_count.toLocaleString("en-US")} (${row.change_percent}%)`;
      return `<tr><th scope="row"><a href="${html(row.url)}">${row.year}</a></th>
        <td>${row.count === null ? "Not reported" : row.count.toLocaleString("en-US")}</td><td>${change}</td></tr>`;
    }).join("");
    const formats = [["counts.csv", "Annual counts · CSV", "text/csv"], ["answer.json", "Answer and sources · JSON", "application/json"]] as const;
    const content = `<nav class="answer-links"><a href="/discover/data/answers">All answers</a><a href="#editions">Compare dates</a><a href="#sources">Sources</a></nav>
      <h1>${html(title)}</h1><p><strong>Evidence through ${date(day)}</strong>${cutoff !== day ? " · Latest edition by " + date(cutoff) : ""}</p>
      <p class="lede">${html(summary)}</p>
      <table class="data-table"><caption>Unintentional drug overdose deaths in Philadelphia</caption>
        <thead><tr><th scope="col">Year</th><th scope="col">Deaths</th><th scope="col">Change from prior year</th></tr></thead><tbody>${rows}</tbody></table>
      <p>These city counts follow where the death occurred. Counts by home address cover a different population.
        ${edition.answerability.exact_2024_city_count ? "The city excludes suicide, homicide and cases of undetermined intent from this series." : ""}</p>
      <p>${html(edition.method)}</p>
      <div class="answer-links">${formats.map(([file, label]) => `<a download href="${base}${file}">${label}</a>`).join("")}</div>
      <section id="editions"><h2>What did the city report by then?</h2>
        <p>Choose a date to see the latest available edition on or before it. The April announcement described a preliminary decline.</p>
        ${lookup(cutoff)}</section>
      <section id="sources"><h2>Sources and limits</h2><p>Philadelphia Department of Public Health · Checked ${date(edition.reviewed)}</p>
        <ul class="answer-list">${edition.sources.map(s => `<li><a href="${html(s.url)}">${html(s.title)}</a> · ${html(s.locator)} · ${s.announced ? "Announced " + date(s.announced) : date(s.published!)}</li>`).join("")}</ul>
        <p>${html(edition.limits)}</p>
        <p>For the geographic definition, see the city’s <a href="https://static1.squarespace.com/static/6386664d01197028e20ce9e1/t/6b213eb8f7e89f3950976eb2/1797340856473/SubstanceUsePhilly%2BData%2BDashboard%2BTechnical%2BNotes%2B-%2BFinal.pdf#page=1">current dashboard methods, page 1</a>. The dated figures above use the announcements and reports available by the selected date.</p>
        <p><a href="/discover/data/graphics/overdose-counts">Compare counts by place of death and residence</a>
          or <a href="/discover/data/graphics/peak-overdoses">compare CDC resident counts with earlier peaks</a>. These are separate series.</p></section>`;
    return { canonical, title: title + " · " + date(day), summary, content, schema: {
      "@type": "Dataset", "@id": url.origin + canonical + "#dataset", name: title, description: summary,
      url: url.origin + canonical, identifier: edition.record_id, version: day, temporalCoverage: "2022/2024",
      spatialCoverage: { "@type": "Place", name: "Philadelphia, Pennsylvania" },
      creator: { "@type": "Organization", name: "The Valley Desk" }, isAccessibleForFree: true,
      isBasedOn: edition.sources.map(s => s.url),
      distribution: formats.map(([file, label, encodingFormat]) => ({
        "@type": "DataDownload", name: label, encodingFormat, contentUrl: url.origin + base + file,
      })),
    } };
  },
};
