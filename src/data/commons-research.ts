import { directoryCatalog } from "../ingest/public-directory-data";
import { barList, namesFor, summarize, summaryLedger } from "../ingest/public-directory-entity";
import { figureFields, publicationFigures, publicationsOverview, studiedSubjects } from "../ingest/public-directory-publications";
import { optionsFor, rows, type Institution } from "../ingest/public-directory-research";
import { ledgerKinds } from "../ingest/public-directory-ui";
import type { DirectoryContext } from "./coverage-institutions";

export const researchActivityEnabled = (env: DirectoryContext) => Boolean(env.VALLEY_DESK_DB) && env.PUBLICATIONS_PUBLIC_ENABLED === "true";

/**
 * The research in the directory, read as data: what is listed by type, when publications appeared
 * and which topics, institutions, journals and subjects lead. Every figure links to its listings.
 */
export async function researchActivityView(env: DirectoryContext, today = new Date().toISOString().slice(0, 10)) {
  const title = "Research activity";
  const heading = `<h1>${title}</h1>`;
  const missing = { status: 200, title, content: `${heading}<p>Research figures are not available right now.</p>` };
  // The directory's publications switch also governs its studies and datasets, and the stored totals include them.
  const db = env.VALLEY_DESK_DB;
  if (!db || !researchActivityEnabled(env)) return missing;
  const [summary, records, figures] = await Promise.all([
    summarize(db),
    rows<{ record: string }>(db, "SELECT record FROM research_institutions ORDER BY id"),
    publicationFigures(db, figureFields.activity),
  ]);
  const refs = records.map(({ record }) => JSON.parse(record) as Institution);
  const names = namesFor(refs, optionsFor(directoryCatalog, new Set(), refs));
  const kinds = barList("Listings by type", summaryLedger(summary).map(({ kind, n, href }) => {
    const many = ledgerKinds.find(([id]) => id === kind)![3];
    return { name: many[0].toUpperCase() + many.slice(1), n, href };
  }), "", "h2");
  if (!kinds && !figures) return missing;
  return {
    status: 200, title,
    content: `${heading}
      <p class="lede">Figures count listings in the directory, which is not a complete record of regional research.</p>
      ${figures ? publicationsOverview(figures, names, today) : ""}
      <div class="research-more">${kinds}${figures ? studiedSubjects(figures) : ""}</div>`,
  };
}
