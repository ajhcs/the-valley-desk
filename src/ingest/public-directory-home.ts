import { datasetsPath, dataCommonsPath, facetSlug } from "./public-directory-research";
import { countyGeometry, countyViewBox } from "./public-directory-counties";
import { browsePath, counties, type DirectoryCatalog } from "./public-directory-data";
import { entityHref, type DirectorySummary, type KindBreakdown, type Names } from "./public-directory-entity";
import { icon } from "./public-directory-icons";
import { count, healthTopic, html, ledgerKinds, searchInput, type LedgerKind } from "./public-directory-ui";

export type DirectoryHomeView = {
  kind: "home";
  data: ReturnType<DirectoryCatalog["home"]>;
  publications?: number;
  summary?: DirectorySummary;
  names?: Names;
  /** Works of each kind by county, topic and institution. */
  breakdown?: KindBreakdown;
  /** Visible research datasets by type of data, most first. */
  dataTypes?: { value: string; name: string; n: number }[];
};
type Row = { name: string; href: string; n?: number; title?: string };
type Kind = Exclude<LedgerKind, "regional-data">;

const states = { PA: "Pennsylvania", NJ: "New Jersey" } as const;
const kindPath = (kind: string) => (kind === "dataset" || kind === "regional-data" ? `${datasetsPath}?kind=${kind}` : `${browsePath}?kind=${kind}`);
const filtered = (kind: string, field: string, value: string) => `${kindPath(kind)}&${field}=${encodeURIComponent(value)}`;
const amount = (kind: LedgerKind, n: number) => {
  const [, , one, many] = ledgerKinds.find(([id]) => id === kind)!;
  return `${count(n)} ${n === 1 ? one : many}`;
};

/**
 * One of the four directions: what it holds, then a chart whose rows are the filters a reader would
 * reach for first. The bars compare the rows; the figures behind them are in each row's title.
 */
function door(kind: Kind, heading: string, by: string, rows: Row[], all: string, extra: Row[] = []) {
  const most = Math.max(1, ...rows.map((row) => row.n ?? 0));
  const item = (row: Row) => `<li${row.n === undefined ? "" : ` style="--share:${Math.max(1, Math.round((row.n / most) * 1000) / 10)}%"`}><a href="${html(row.href)}"${row.title ? ` title="${html(row.title)}"` : ""}>${html(row.name)}</a></li>`;
  const path = kind === "dataset" ? datasetsPath : kindPath(kind);
  return `<section class="home-door door-${kind}" aria-labelledby="door-${kind}">
      <h2 id="door-${kind}"><a href="${html(path)}">${heading}${icon("arrow")}</a></h2>
      ${extra.length ? `<ul class="door-first">${extra.map(item).join("")}</ul>` : ""}
      ${rows.length ? `<p class="door-by">${by}</p><ul class="door-rows">${rows.map(item).join("")}</ul>` : ""}
      <p class="door-all"><a href="${html(path)}">${all}</a></p>
    </section>`;
}

type Layer = { id: string; label: string; kind?: LedgerKind; values: Map<string, number>; href: (slug: string) => string };

/**
 * The counties as a shaded map that is also their links. Each kind is a layer with its own shades and
 * its own links; the switch above shows one layer at a time and needs no script. Outlines are drawn
 * once and reused. A layer that is not shown is out of the tab order.
 */
function countyMap(layers: Layer[], unit: string) {
  const drawn = layers.map((layer, i) => {
    // Philadelphia has many times the listings of any other county, so the shades follow the order of magnitude.
    const held = [...layer.values.values()].filter(Boolean).map(Math.log);
    const low = Math.min(...held), range = Math.max(...held) - low;
    const tone = (n: number) => !n ? 0 : range ? 1 + Math.round((3 * (Math.log(n) - low)) / range) : 4;
    return `<g class="county-layer layer-${layer.id}${i ? "" : " is-first"}" role="list" aria-label="${html(layer.label)} by county">${counties.map((c) => {
      const slug = facetSlug(c.name), n = layer.values.get(slug) ?? 0;
      const label = `${c.name} County, ${states[c.state]}, ${layer.kind ? amount(layer.kind, n) : `${count(n)} ${n === 1 ? unit.replace(/s$/, "") : unit}`}`;
      return `<g role="listitem" data-tone="${tone(n)}"><a class="c-${c.fips}" href="${html(layer.href(slug))}" aria-label="${html(label)}"><title>${html(label)}</title><use href="#county-${c.fips}"/></a></g>`;
    }).join("")}</g>`;
  });
  return `<figure class="home-map">
      ${layers.length > 1 ? `<fieldset class="map-switch"><legend class="sr-only">Show on the map</legend>${layers.map((layer, i) =>
        `<label class="switch-${layer.id}"><input type="radio" name="home-map" value="${layer.id}"${i ? "" : " checked"}><span>${layer.label}</span></label>`).join("")}</fieldset>` : ""}
      <svg class="county-map" viewBox="${countyViewBox}">
        <defs>${counties.map((c) => `<path id="county-${c.fips}" d="${countyGeometry[c.fips].path}" fill-rule="evenodd"/>`).join("")}</defs>
        ${drawn.join("")}
        <g class="county-rings" aria-hidden="true">${counties.map((c) => `<use class="c-${c.fips}" href="#county-${c.fips}"/>`).join("")}</g>
        <g class="county-labels" aria-hidden="true">${counties.map((c) => {
          const { x, y } = countyGeometry[c.fips];
          return `<text x="${x}" y="${y}" dy=".35em">${c.name === "Philadelphia" ? "Phila." : c.name === "Montgomery" ? "Montg." : c.name}</text>`;
        }).join("")}</g>
      </svg>
      <figcaption class="county-map-scale"><span>Fewer</span><i aria-hidden="true"></i><span>More</span></figcaption>
    </figure>`;
}

/**
 * Institutions against the kinds of listing. A dot's area is the institution's share of the largest
 * figure in its column, so each column shows who to look at for that kind. Every dot is a link.
 */
function institutionMatrix(values: Map<string, Map<string, number>>, names: Names, kinds: readonly Kind[]) {
  const total = (by: Map<string, number>) => kinds.reduce((sum, kind) => sum + (by.get(kind) ?? 0), 0);
  // A leader in any one kind belongs here, not only the institutions with the most publications.
  const leaders = kinds.flatMap((kind) => [...values].filter(([, by]) => by.get(kind)).sort((a, b) => b[1].get(kind)! - a[1].get(kind)!).slice(0, 4).map(([id]) => id));
  const largest = [...values].sort((a, b) => total(b[1]) - total(a[1])).map(([id]) => id);
  const picked = new Set(leaders);
  for (const id of largest) if (picked.size < 10) picked.add(id);
  const rows = largest.filter((id) => picked.has(id)).slice(0, 12);
  if (!rows.length) return "";
  const most = new Map(kinds.map((kind) => [kind, Math.max(1, ...rows.map((id) => values.get(id)!.get(kind) ?? 0))]));
  const label = (kind: Kind) => kind === "project" ? "Software" : kind === "study" ? "Studies" : kind === "dataset" ? "Datasets" : "Publications";
  return `<div class="home-matrix-wrap"><table class="home-matrix"><caption class="sr-only">Listings by institution and type. Larger dots mean more listings within a column.</caption>
      <thead><tr><td></td>${kinds.map((kind) => `<th scope="col">${label(kind)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((id) => `<tr><th scope="row"><a href="${html(entityHref("institution", id))}">${html(names.institution(id))}</a></th>${kinds.map((kind) => {
        const n = values.get(id)!.get(kind) ?? 0;
        if (!n) return `<td><span class="sr-only">None</span></td>`;
        const words = `${names.institution(id)}: ${amount(kind, n)}`;
        return `<td class="dot-${kind}"><a href="${html(filtered(kind, "institution", id))}" title="${html(words)}" aria-label="${html(words)}"><i style="--size:${Math.max(.16, Math.sqrt(n / most.get(kind)!)).toFixed(2)}"></i></a></td>`;
      }).join("")}</tr>`).join("")}</tbody></table></div>`;
}

/** Questions the public data can open, for a reader who wants to look rather than find. */
const commonsDoor = (research: boolean) => `<section class="home-commons" aria-labelledby="home-commons-title">
    <h2 id="home-commons-title"><a href="${dataCommonsPath}">Data Commons${icon("arrow")}</a></h2>
    <p>Explore public data about the region, one county beside another.</p>
    <ul>
      <li><a href="${dataCommonsPath}?view=explore&amp;a=county-health-rankings-2025%2Fv147&amp;chart=rank">Where is life expectancy highest?</a></li>
      <li><a href="${dataCommonsPath}?view=explore&amp;a=county-health-rankings-2025%2Fv147&amp;b=cdc-fu4u-a9bh%2Fdisability-ageadjprv&amp;chart=relate">Do counties with more disability have shorter lives?</a></li>
      <li><a href="${dataCommonsPath}?view=sites">Which health services are near me?</a></li>
      ${research ? `<li><a href="${dataCommonsPath}?view=research">What is being studied here?</a></li>` : ""}
    </ul>
  </section>`;

export function renderDirectoryHome(
  catalog: DirectoryCatalog,
  { data: home, publications = 0, summary, names, breakdown, dataTypes = [] }: DirectoryHomeView,
  commons = false,
) {
  const research = summary && names && breakdown;
  const has = (kind: LedgerKind) => Boolean(research && summary.kinds[kind]?.works);
  const rowsOf = (field: "topic" | "county", kind: LedgerKind, name: (value: string) => string): Row[] =>
    [...(breakdown?.[field] ?? [])].flatMap(([value, by]) => by.get(kind) ? [{ name: name(value), n: by.get(kind)!, href: filtered(kind, field, value), title: amount(kind, by.get(kind)!) }] : [])
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  const software: Row[] = home.languages.slice(0, 7).map(({ name, count: n }) => ({ name, n, href: filtered("project", "language", name), title: amount("project", n) }));
  const topics: Row[] = research && publications ? rowsOf("topic", "publication", names.topic).filter((row) => healthTopic(row.name)).slice(0, 7) : [];
  const regional = summary?.kinds["regional-data"]?.works ?? 0;
  const doors = [
    publications ? door("publication", "A publication", "By topic", topics, "All publications") : "",
    has("dataset") || regional ? door("dataset", "A dataset", "By type of data",
      dataTypes.filter(({ value }) => value !== "other").slice(0, has("dataset") && regional ? 6 : 7).map(({ value, name, n }) => ({ name, n, href: filtered("dataset", "datatype", value), title: amount("dataset", n) })),
      "All datasets", regional ? [{ name: "Public data about the region", href: kindPath("regional-data") }] : []) : "",
    door("project", "Software", "By language", software, "All software"),
    has("study") ? door("study", "A clinical study", "By county", rowsOf("county", "study", (value) => names!.county(value)).slice(0, 7), "All clinical studies",
      [{ name: "Recruiting now", href: filtered("study", "status", "RECRUITING") }]) : "",
  ].filter(Boolean);

  const unit = research ? "listings" : "projects";
  const kinds = (["publication", "dataset", "project", "study"] as const).filter(has);
  const everything = new Map(research
    ? summary.facets.county.map((row) => [row.value, row.n])
    : home.counties.map((row) => [facetSlug(row.name), row.count]));
  const layers: Layer[] = [
    { id: "all", label: research ? "Everything" : "Software", values: everything,
      href: (slug) => research ? entityHref("county", slug) : catalog.entityHref("county", counties.find((c) => facetSlug(c.name) === slug)!.name) },
    ...kinds.flatMap((kind): Layer[] => {
      const values = new Map([...breakdown!.county].flatMap(([slug, by]) => by.get(kind) ? [[slug, by.get(kind)!] as const] : []));
      const label = { publication: "Publications", dataset: "Datasets", project: "Software", study: "Clinical studies" }[kind];
      return values.size ? [{ id: kind, label, kind, values, href: (slug) => filtered(kind, "county", slug) }] : [];
    }),
  ];
  const matrix = research ? institutionMatrix(breakdown.institution, names, kinds) : "";
  const examples = commons
    ? ["Diabetes in Camden County", has("study") ? "Clinical trials about asthma" : "Health centers in Philadelphia"]
    : home.examples.slice(0, 2);
  return `<div class="frame home">
    <header class="home-opening">
      <h1>What are you looking for?</h1>
      <p class="lede">Healthcare research and data from the nine counties of the Delaware Valley.</p>
      <form class="home-search" role="search" action="/discover/search" method="get">
        ${searchInput("", "Search everything")}
      </form>
      <ul class="home-examples" aria-label="Example searches">${examples.map((q) => `<li><a href="/discover/search?q=${encodeURIComponent(q)}">${html(q)}</a></li>`).join("")}${research ? `<li><a href="/discover/new">What’s new</a></li>` : ""}</ul>
    </header>
    <div class="home-doors" style="--doors:${doors.length}">${doors.join("")}</div>
    <div class="home-where${matrix ? "" : " is-single"}">
      <section class="home-counties" aria-labelledby="home-counties-title">
        <h2 id="home-counties-title">Find research by county</h2>
        ${countyMap(layers, unit)}
      </section>
      ${matrix ? `<section class="home-institutions" aria-labelledby="home-institutions-title">
        <h2 id="home-institutions-title">Find research by institution</h2>
        ${matrix}
      </section>` : ""}
    </div>
    ${commons ? commonsDoor(Boolean(publications)) : ""}
  </div>`;
}
