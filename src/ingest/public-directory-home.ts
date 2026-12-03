import { dataCommonsPath } from "./public-directory-research";
import { countyGeometry, countyViewBox } from "./public-directory-counties";
import { browsePath, counties, type DirectoryCatalog } from "./public-directory-data";
import { entityHref, summaryLedger, type DirectorySummary, type Names } from "./public-directory-entity";
import { icon } from "./public-directory-icons";
import { count, healthTopic, html, ledgerKinds, searchInput } from "./public-directory-ui";
import { homeActivity, type PublicationFigures } from "./public-directory-publications";
import type { Listing } from "./public-directory-research";

export type DirectoryHomeView = {
  kind: "home";
  data: ReturnType<DirectoryCatalog["home"]>;
  publications?: number;
  summary?: DirectorySummary;
  names?: Names;
  /** Publication figures and the newest publications, once the stored summaries hold them. */
  activity?: { figures: PublicationFigures; recent: Listing[]; today: string };
};
type Row = { name: string; href: string; n: number; tone?: string };

const states = { PA: "Pennsylvania", NJ: "New Jersey" } as const;

/** A row's share of the largest figure in its table, drawn as the length of the rule beneath it. */
const tallyItems = (rows: Row[], most: number) =>
  rows
    .map(
      (r) =>
        `<li${r.tone ? ` class="tally-${r.tone}"` : ""} style="--share:${most ? Math.round((r.n / most) * 1000) / 10 : 0}%"><a href="${html(r.href)}">${html(r.name)}</a><span>${count(r.n)}</span></li>`,
    )
    .join("");

/** A counted table whose rules double as bars. With a limit, the rows past it sit behind a disclosure. */
function tally(id: string, heading: string, rows: Row[], limit = Infinity, foot = "") {
  if (!rows.length) return "";
  const most = Math.max(...rows.map((r) => r.n));
  const rest = rows.slice(limit);
  const more = rest.length
    ? `<details class="tally-more"><summary>Show all ${count(rows.length)}</summary><ul>${tallyItems(rest, most)}</ul></details>`
    : "";
  return `<section class="tally home-${id}" aria-labelledby="home-${id}-title"><h3 id="home-${id}-title">${heading}</h3><ul>${tallyItems(rows.slice(0, limit), most)}</ul>${more}${foot}</section>`;
}

/** The counties as a shaded map that is also their links. Each county is a link named in full, with
 *  its count, for keyboards, screen readers and the hover tooltip; the shade says how many listings it
 *  has. Names sit in a layer above every county so a neighbour never covers one; that layer repeats the
 *  links for the pointer only. The outline of a county under the pointer or in focus is drawn again
 *  above every county. */
function countyMap(rows: { fips: string; name: string; state: keyof typeof states; href: string; n: number }[], unit: string) {
  const most = Math.max(...rows.map((row) => row.n), 1);
  const shapes = rows.map(({ fips, name, state, href: url, n }) => {
    const label = `${name} County, ${states[state]}, ${count(n)} ${n === 1 ? unit.replace(/s$/, "") : unit}`;
    const tone = n ? Math.max(1, Math.ceil(Math.sqrt(n / most) * 4)) : 0;
    return `<g role="listitem" data-tone="${tone}"><a class="c-${fips}" href="${html(url)}" aria-label="${html(label)}"><title>${html(label)}</title><path id="county-${fips}" d="${countyGeometry[fips].path}" fill-rule="evenodd"/></a></g>`;
  });
  const labels = rows.map(({ fips, name, href: url }) => {
    const { x, y } = countyGeometry[fips];
    const short = name === "Philadelphia" ? "Phila." : name === "Montgomery" ? "Montg." : name;
    return `<a class="c-${fips}" href="${html(url)}" tabindex="-1"><text x="${x}" y="${y}" dy=".35em">${short}</text></a>`;
  });
  return `<section class="home-counties" aria-labelledby="home-counties-title">
    <h2 id="home-counties-title">Research by county</h2>
    <svg class="county-map" viewBox="${countyViewBox}" role="list">
      <g class="county-shapes" role="none">${shapes.join("")}</g>
      <g class="county-rings" aria-hidden="true">${rows.map(({ fips }) => `<use class="c-${fips}" href="#county-${fips}"/>`).join("")}</g>
      <g class="county-labels" aria-hidden="true">${labels.join("")}</g>
    </svg>
    <p class="county-map-scale"><span>Fewer ${unit}</span><i aria-hidden="true"></i><span>More ${unit}</span></p>
  </section>`;
}

const commonsWays = `<section class="home-commons" aria-labelledby="home-commons-title">
    <div class="home-section-head">
      <h2 id="home-commons-title">Explore the Data Commons</h2>
      <a href="${dataCommonsPath}?view=records">Browse source records ${icon("arrow")}</a>
    </div>
    <ul>
      <li><a href="${dataCommonsPath}?view=comparisons">${icon("regional")}<span>Compare counties</span>${icon("arrow")}</a><p>Health care jobs, pay, personal income and business applications.</p></li>
      <li><a href="${dataCommonsPath}?view=measures">${icon("dataset")}<span>Explore measures</span>${icon("arrow")}</a><p>Health, population and access by county or neighborhood.</p></li>
      <li><a href="${dataCommonsPath}?view=sites">${icon("place")}<span>Find service sites</span>${icon("arrow")}</a><p>Health centers, pharmacies, hospitals and food sites by county.</p></li>
      <li><a href="${dataCommonsPath}?view=finances">${icon("institution")}<span>Hospital finances</span>${icon("arrow")}</a><p>IRS filings by organization and Medicare reports by facility.</p></li>
    </ul>
  </section>`;

export function renderDirectoryHome(
  catalog: DirectoryCatalog,
  { data: home, publications = 0, summary, names, activity }: DirectoryHomeView,
  commons = false,
) {
  const research = summary && names && publications;
  const topicRows: Row[] = (research
    ? summary.facets.topic
        .filter((r) => healthTopic(names.topic(r.value)))
        .map((r) => ({ name: names.topic(r.value), href: entityHref("topic", r.value), n: r.n }))
    : home.topics.map((r) => ({ name: r.name, href: catalog.entityHref("topic", r.name), n: r.count }))).slice(0, 8);
  const countyCounts = new Map<string, number>(
    research
      ? summary.facets.county.map((r) => [names.county(r.value), r.n])
      : home.counties.map((r) => [r.name, r.count]),
  );
  const countyRows = counties.map((c) => ({
    ...c,
    href: research ? entityHref("county", c.name.toLowerCase()) : catalog.entityHref("county", c.name),
    n: countyCounts.get(c.name) ?? 0,
  }));
  const institutionRows: Row[] = research
    ? summary.facets.institution.map((r) => ({ name: names.institution(r.value), href: entityHref("institution", r.value), n: r.n }))
    : home.institutions.map((r) => ({ name: r.name, href: catalog.entityHref("institution", r.name), n: r.count }));
  const unit = research ? "listings" : "projects";
  const week = research && summary.week ? Object.values(summary.week).reduce((sum, n) => sum + (n ?? 0), 0) : 0;
  const examples = commons
    ? ["Diabetes in Camden County", research && summary.kinds.study?.works ? "Clinical trials about asthma" : "Health centers in Philadelphia"]
    : home.examples.slice(0, 2);
  const map = countyMap(countyRows, unit);
  // Listings by type: the same five kinds, in the same order and colours, as every listing's label.
  const typeRows: Row[] = research
    ? summaryLedger(summary).map((entry) => {
        const many = ledgerKinds.find(([kind]) => kind === entry.kind)![3];
        return { name: many[0].toUpperCase() + many.slice(1), href: entry.href!, n: entry.n, tone: entry.kind };
      })
    : [];
  const weekLink = week ? `<p class="tally-foot"><a href="${browsePath}?sort=activity">${count(week)} new or updated this week</a></p>` : "";
  const searchLabel = commons ? "Search data and research" : "Search the research directory";
  return `<div class="frame home">
    <div class="home-opening">
      <header class="home-head">
        <h1>${commons ? 'The Delaware Valley, <em>in data.</em>' : "Healthcare research in the Delaware Valley"}</h1>
        <p class="lede">${commons
          ? "Compare health measures, find local services and explore research across nine counties."
          : research ? "Explore the region’s research by topic, institution or county." : `${count(home.total)} research software projects.`}</p>
      </header>
      <div class="home-feature">${map}</div>
      <div class="home-query">
        <form class="home-search" role="search" action="/discover/search" method="get">
          ${searchInput("", "Ask a question", { label: searchLabel, buttonText: "Search" })}
        </form>
        ${examples.length ? `<div class="home-examples"><span>Try</span><ul>${examples.map(q => `<li><a href="/discover/search?q=${encodeURIComponent(q)}">${html(q)}</a></li>`).join("")}</ul></div>` : ""}
      </div>
    </div>
    ${commons ? commonsWays : ""}
    ${activity && summary
      ? homeActivity(activity.figures, {
          span: [summary.kinds.publication?.first ?? null, summary.kinds.publication?.last ?? null],
          recent: activity.recent,
          catalog,
          today: activity.today,
        })
      : ""}
    <section class="home-directory" aria-labelledby="home-directory-title">
      <div class="home-section-head">
        <h2 id="home-directory-title">Research directory</h2>
        <a href="/discover/new">What’s new ${icon("arrow")}</a>
      </div>
      <div class="home-ways">
        ${tally("types", "Listing types", typeRows, Infinity, weekLink)}
        ${tally("topics", "Topics", topicRows)}
      </div>
      ${tally("institutions", `Institutions <span class="muted">${count(institutionRows.length)}</span>`, institutionRows, 15)}
    </section>
  </div>`;
}
