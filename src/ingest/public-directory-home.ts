import { dataCommonsPath } from "./public-directory-research";
import { countyGeometry, countyViewBox } from "./public-directory-counties";
import { counties, type DirectoryCatalog } from "./public-directory-data";
import { entityHref, summaryLedger, type DirectorySummary, type Names } from "./public-directory-entity";
import { icon } from "./public-directory-icons";
import { count, healthTopic, html, ledgerKinds, partialDateText, searchInput } from "./public-directory-ui";
import { homeActivity, homeSpotlight, type PublicationFigures } from "./public-directory-publications";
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
    <h2 id="home-counties-title">Research ${unit === "projects" ? "software projects" : "listings"} by county</h2>
    <svg class="county-map" viewBox="${countyViewBox}" role="list">
      <g class="county-shapes" role="none">${shapes.join("")}</g>
      <g class="county-rings" aria-hidden="true">${rows.map(({ fips }) => `<use class="c-${fips}" href="#county-${fips}"/>`).join("")}</g>
      <g class="county-labels" aria-hidden="true">${labels.join("")}</g>
    </svg>
    <p class="county-map-scale"><span>Fewer ${unit}</span><i aria-hidden="true"></i><span>More ${unit}</span></p>
  </section>`;
}

/** The main ways into the data commons. */
const commonsWays = `<section class="home-commons" aria-labelledby="home-commons-title">
    <div class="home-section-head">
      <h2 id="home-commons-title">Data Commons</h2>
      <a href="${dataCommonsPath}?view=records">Source records ${icon("arrow")}</a>
    </div>
    <ul>
      <li><a href="${dataCommonsPath}?view=comparisons">${icon("regional")}<span>Compare two counties</span>${icon("arrow")}</a></li>
      <li><a href="${dataCommonsPath}?view=explore">${icon("place")}<span>Explore all nine counties</span>${icon("arrow")}</a></li>
      <li><a href="${dataCommonsPath}?view=measures">${icon("dataset")}<span>Explore measures</span>${icon("arrow")}</a></li>
      <li><a href="${dataCommonsPath}?view=sites">${icon("place")}<span>Find service sites</span>${icon("arrow")}</a></li>
      <li><a href="${dataCommonsPath}?view=finances">${icon("institution")}<span>Hospital finances</span>${icon("arrow")}</a></li>
    </ul>
  </section>`;

/** The kinds of listing as one band of figures. Each figure is the way into its kind. */
function kindBand(rows: Row[], foot: string) {
  if (!rows.length) return "";
  return `<nav class="home-kinds" aria-label="Listings by type">
      <ul>${rows.map((r) => `<li class="tally-${r.tone}"><a href="${html(r.href)}"><strong>${count(r.n)}</strong><span>${html(r.name)}</span></a></li>`).join("")}</ul>
      ${foot}
    </nav>`;
}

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
  const range = summary?.weekRange;
  const weekLink = week ? `<p class="tally-foot"><a href="/discover/new${range ? `?date_from=${html(range.from)}&amp;date_to=${html(range.to)}` : ""}">${range ? `${count(week)} new or updated · ${partialDateText(range.from)} – ${partialDateText(range.to)}` : "What’s new"}</a></p>` : "";
  const searchLabel = "Search the research directory";
  return `<div class="frame home">
    <div class="home-opening">
      <header class="home-head">
        <h1>${commons ? "The Delaware Valley in data" : "Healthcare research in the Delaware Valley"}</h1>
        <p class="lede">${commons ? "Health data and research across nine counties" : research ? "Explore the region’s research by topic, institution or county." : `${count(home.total)} research software projects.`}</p>
      </header>
      <div class="home-query">
        <form class="home-search" role="search" action="/discover/search" method="get">
          ${searchInput("", commons ? "Search the Desk" : "Ask a question", commons ? {} : { label: searchLabel, buttonText: "Search" })}
        </form>
        ${examples.length ? `<ul class="home-examples" aria-label="Example searches">${examples.map(q => `<li><a href="/discover/search?q=${encodeURIComponent(q)}">${html(q)}</a></li>`).join("")}</ul>` : ""}
      </div>
      <div class="home-feature">${map}</div>
    </div>
    ${kindBand(typeRows, weekLink)}
    ${homeSpotlight(activity?.figures, commons)}
    ${activity && summary
      ? homeActivity(activity.figures, {
          recent: activity.recent,
          catalog,
        })
      : ""}
    <section class="home-directory" aria-labelledby="home-directory-title">
      <h2 id="home-directory-title" class="sr-only">Research directory</h2>
      <div class="home-ways">
        ${tally("topics", "Topics", topicRows)}
        ${tally("institutions", `Institutions <span class="muted">${count(institutionRows.length)}</span>`, institutionRows, 8)}
      </div>
    </section>
    ${commons ? commonsWays : ""}
  </div>`;
}
