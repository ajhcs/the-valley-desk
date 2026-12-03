import { browsePath, counties } from "./public-directory-data";
import { entityHref, type Names } from "./public-directory-entity";
import { icon } from "./public-directory-icons";
import { facetSlug, renderListingCards, rows, type Listing, type ResearchDb } from "./public-directory-research";
import { count, healthTopic, html, partialDateText } from "./public-directory-ui";
import type { DirectoryCatalog } from "./public-directory-data";

export const connectionsPath = "/discover/connections";
const publicationsPath = `${browsePath}?kind=publication`;

type Tally = { value: string; n: number };
export type PublicationFigures = {
  total: number;
  open: number;
  /** Publications that name two or more counties, and those that name at least one. */
  multi: number;
  located: number;
  journals: number;
  months: Map<string, number>;
  years: Map<string, number>;
  venues: Tally[];
  topics: Tally[];
  institutions: Tally[];
  counties: Tally[];
  /** Institutions at their top level: a medical school counts toward its university. */
  roots: Tally[];
  /** Shared publications by pair, keyed "a|b" with the two IDs in order. */
  rootPairs: Map<string, number>;
  countyPairs: Map<string, number>;
  topicMulti: Map<string, number>;
  topicLocated: Map<string, number>;
  /** The newest publications naming three or more counties. */
  bridge: string[];
  terms: Tally[];
  termSince: string;
};

/** What each page reads, so a page costs only the rows it shows. */
export const figureFields = {
  home: ["open", "journals", "month", "venue", "root", "institution", "term", "term-since"],
  landing: ["open", "multi", "journals", "month", "venue", "topic", "root"],
  filters: ["open", "year", "topic", "institution", "county"],
  connections: ["multi", "located", "county", "county-pair", "root", "root-pair", "topic-multi", "topic-located", "bridge"],
} as const;

/**
 * Publication figures written by ops/research-summary.sql. Returns nothing while that table is
 * missing or mid-refresh, and the pages then leave these sections out. The total is written last.
 */
export async function publicationFigures(db: ResearchDb, fields: readonly string[]): Promise<PublicationFigures | undefined> {
  let found: { field: string; value: string; other: string; n: number }[];
  try {
    const wanted = ["total", ...fields];
    found = await rows(
      db,
      `SELECT field,value,other,n FROM research_summary_publications WHERE field IN (${wanted.map(() => "?").join(",")}) ORDER BY field,n DESC,value`,
      ...wanted,
    );
  } catch {
    return undefined;
  }
  const of = (field: string) => found.filter((row) => row.field === field);
  const one = (field: string) => of(field)[0]?.n ?? 0;
  const list = (field: string) => of(field).map(({ value, n }) => ({ value, n }));
  const map = (field: string) => new Map(of(field).map((row) => [row.value, row.n]));
  const pairs = (field: string) => new Map(of(field).map((row) => [row.value + "|" + row.other, row.n]));
  const total = one("total");
  if (!total) return undefined;
  return {
    total,
    open: one("open"),
    multi: one("multi"),
    located: one("located"),
    journals: one("journals"),
    months: map("month"),
    years: map("year"),
    venues: list("venue"),
    topics: list("topic"),
    institutions: list("institution"),
    counties: list("county"),
    roots: list("root"),
    rootPairs: pairs("root-pair"),
    countyPairs: pairs("county-pair"),
    topicMulti: map("topic-multi"),
    topicLocated: map("topic-located"),
    bridge: of("bridge").sort((a, b) => b.other.localeCompare(a.other) || a.value.localeCompare(b.value)).map((row) => row.value),
    terms: list("term"),
    termSince: of("term-since")[0]?.value ?? "",
  };
}

const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");
const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (key: string) => `${monthNames[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

function monthRange(from: string, to: string) {
  const out: string[] = [];
  let [year, month] = from.split("-").map(Number);
  const [lastYear, lastMonth] = to.split("-").map(Number);
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    out.push(`${year}-${String(month).padStart(2, "0")}`);
    if (++month > 12) (month = 1), year++;
  }
  return out;
}

/**
 * The months a chart shows: from the first month that holds a real share of the busiest month's
 * publications to the current month, and at most five years. Months before that are a thin tail
 * of early records, and a date in the future is a scheduled issue rather than activity.
 */
export function chartMonths(months: Map<string, number>, today: string) {
  const thisMonth = today.slice(0, 7);
  const dated = [...months].filter(([key]) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key) && key <= thisMonth).sort((a, b) => a[0].localeCompare(b[0]));
  if (!dated.length) return [];
  const peak = Math.max(...dated.map(([, n]) => n));
  const first = dated.find(([, n]) => n * 4 >= peak)![0];
  const earliest = `${Number(thisMonth.slice(0, 4)) - 5}-${thisMonth.slice(5)}`;
  return monthRange(first > earliest ? first : earliest, dated.at(-1)![0]);
}

function niceStep(maximum: number, ticks: number) {
  const raw = maximum / ticks;
  const power = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((value) => value >= raw) ?? raw;
}

const yearHref = (year: string) => `${publicationsPath}&date_from=${year}&date_to=${year}`;

/**
 * Publications by month as columns. It is HTML so the year labels stay legible at any width and
 * link to that year's publications. The label read aloud gives the total and the busiest month.
 */
export function monthChart(months: Map<string, number>, today: string, { name, compact = false }: { name: string; compact?: boolean }) {
  const keys = chartMonths(months, today);
  if (keys.length < 6) return "";
  const values = keys.map((key) => months.get(key) ?? 0);
  const most = Math.max(1, ...values);
  const step = Math.max(1, niceStep(most, compact ? 2 : 3));
  const top = Math.ceil(most / step) * step;
  const grid: string[] = [];
  for (let value = step; value <= top; value += step) grid.push(`<span style="--y:${((value / top) * 100).toFixed(2)}%"><em>${count(value)}</em></span>`);
  const bars = keys
    .map((key, i) => `<i style="--v:${((values[i] / top) * 100).toFixed(2)}%"><b>${monthName(key).replace(/^(\w{3})\w*/, "$1")} · ${count(values[i])}</b></i>`)
    .join("");
  const years: string[] = [];
  keys.forEach((key, i) => {
    if (i !== 0 && !key.endsWith("-01")) return;
    const next = keys.findIndex((other, at) => at > i && other.endsWith("-01"));
    const width = next === -1 ? keys.length - i : next - i;
    const year = key.slice(0, 4);
    years.push(`<span style="grid-column:${i + 1} / span ${width}">${width >= 3 ? `<a href="${html(yearHref(year))}">${year}</a>` : ""}</span>`);
  });
  const sum = values.reduce((a, b) => a + b, 0);
  const summary = `${name}: ${count(sum)} dated ${monthName(keys[0])} to ${monthName(keys.at(-1)!)}. Busiest month: ${monthName(keys[values.indexOf(most)])}, ${count(most)}.`;
  return `<div class="month-chart${compact ? " is-compact" : ""}" style="--n:${keys.length}">
    <div class="mc-grid" aria-hidden="true">${grid.join("")}</div>
    <div class="mc-bars" role="img" aria-label="${html(summary)}">${bars}</div>
    <div class="mc-years">${years.join("")}</div>
  </div>`;
}

type Bar = { name: string; n: number; href?: string; shown?: string };
/** A counted list whose rules double as bars: each row's rule is as long as its share of the largest. */
function barList(heading: string, bars: Bar[], note = "") {
  if (!bars.length) return "";
  const most = Math.max(1, ...bars.map((bar) => bar.n));
  return `<section class="bar-list"><h3>${heading}</h3><ul>${bars
    .map(
      (bar) =>
        `<li style="--share:${Math.round((bar.n / most) * 1000) / 10}%">${bar.href ? `<a href="${html(bar.href)}">${html(bar.name)}</a>` : `<span class="bar-name">${html(bar.name)}</span>`}<span class="bar-n">${bar.shown ?? count(bar.n)}</span></li>`,
    )
    .join("")}</ul>${note}</section>`;
}

type Figure = [value: string, label: string, detail?: string];
/** A few headline figures on one ruled band: the number, what it counts, and one line of context. */
const figureBand = (figures: Figure[]) =>
  `<dl class="figure-band">${figures
    .map(([value, label, detail]) => `<div><dt>${label}</dt><dd><strong>${value}</strong>${detail ? `<span>${detail}</span>` : ""}</dd></div>`)
    .join("")}</dl>`;

/** Average publications a month across the months charted, the current month left out as incomplete. */
function monthlyRate(months: Map<string, number>, today: string) {
  const keys = chartMonths(months, today).filter((key) => key < today.slice(0, 7));
  if (keys.length < 3) return "";
  const rate = keys.reduce((sum, key) => sum + (months.get(key) ?? 0), 0) / keys.length;
  return `about ${count(rate >= 10 ? Math.round(rate) : Math.round(rate * 10) / 10)} a month since ${keys[0].slice(0, 4)}`;
}

const topicBars = (figures: PublicationFigures, names: Names, limit: number): Bar[] =>
  figures.topics
    .map((row) => ({ name: names.topic(row.value), n: row.n, href: `${publicationsPath}&topic=${encodeURIComponent(row.value)}` }))
    .filter((bar) => healthTopic(bar.name))
    .slice(0, limit);
const rootBars = (figures: PublicationFigures, names: Names, limit: number): Bar[] =>
  figures.roots.slice(0, limit).map((row) => ({ name: names.institution(row.value), n: row.n, href: entityHref("institution", row.value) }));
/** A journal has no page or filter of its own, so its row is a figure without a link. */
const venueBars = (figures: PublicationFigures, limit: number): Bar[] =>
  figures.venues.slice(0, limit).map((row) => ({ name: row.value.split(" : ")[0].trim() || row.value, n: row.n }));

/**
 * The publications landing page's opening: totals, the open-access share, publications by month,
 * and the topics, institutions and journals with the most. The listings follow it.
 */
export function publicationsOverview(figures: PublicationFigures, names: Names, today: string) {
  const chart = monthChart(figures.months, today, { name: "Publications by month", compact: true });
  return `<section class="pub-overview" aria-label="Publications at a glance">
    ${figureBand([
      [count(figures.total), "Publications", monthlyRate(figures.months, today)],
      [percent(figures.open, figures.total), "Open access", `${count(figures.open)} free to read`],
      [count(figures.multi), "Cross-county", "name two or more counties"],
      [count(figures.journals), "Journals", figures.venues[0] ? `led by ${html(venueBars(figures, 1)[0].name)}` : ""],
    ])}
    ${chart ? `<div class="pub-pulse"><h2>Publications by month</h2>${chart}</div>` : ""}
    <div class="pub-leaders">
      ${barList("Topics", topicBars(figures, names, 8))}
      ${barList("Institutions", rootBars(figures, names, 8))}
      ${barList("Journals", venueBars(figures, 8))}
    </div>
    <p class="pub-more"><a href="${connectionsPath}">What counties and institutions share ${icon("arrow")}</a></p>
  </section>`;
}

/** Subject headings that say who was studied or how, not what: left out of "most-studied subjects". */
const generalTerms = new Set(
  [
    "Humans", "Male", "Female", "Adult", "Middle Aged", "Aged", "Aged, 80 and over", "Young Adult", "Adolescent", "Child",
    "Child, Preschool", "Infant", "Infant, Newborn", "Animals", "Mice", "Rats", "Mice, Inbred C57BL", "Mice, Knockout",
    "Disease Models, Animal", "Retrospective Studies", "Prospective Studies", "Cohort Studies", "Cross-Sectional Studies",
    "Longitudinal Studies", "Case-Control Studies", "Follow-Up Studies", "Treatment Outcome", "Risk Factors", "Time Factors",
    "Surveys and Questionnaires", "United States", "Pennsylvania", "Philadelphia", "New Jersey", "Prognosis", "Incidence",
    "Prevalence", "Risk Assessment", "Reproducibility of Results", "Pregnancy", "Registries", "Databases, Factual",
    "Sensitivity and Specificity", "Predictive Value of Tests", "Severity of Illness Index", "Age Factors", "Sex Factors",
    "Double-Blind Method", "Pilot Projects", "Feasibility Studies", "Cell Line, Tumor", "Cell Line", "Cells, Cultured",
    "Randomized Controlled Trials as Topic", "Clinical Trials as Topic", "Qualitative Research", "Signal Transduction",
  ].map((term) => term.toLowerCase()),
);

/**
 * The home page's view of activity: headline figures, publications by month, the newest
 * publications and the subjects studied most in the past year.
 */
export function homeActivity(
  figures: PublicationFigures,
  { span, recent, catalog, today }: { span: [string | null, string | null]; recent: Listing[]; catalog: DirectoryCatalog; today: string },
) {
  const chart = monthChart(figures.months, today, { name: "Publications by month" });
  const outside = figures.total - chartMonths(figures.months, today).reduce((sum, key) => sum + (figures.months.get(key) ?? 0), 0);
  const since = figures.termSince;
  const terms = figures.terms.filter((term) => !generalTerms.has(term.value.toLowerCase())).slice(0, 24);
  const dates = span[0] && span[1] ? `${partialDateText(span[0].slice(0, 7))} – ${partialDateText(span[1].slice(0, 7))}` : "";
  return `<section class="home-activity" aria-labelledby="home-activity-title">
    <div class="home-section-head">
      <h2 id="home-activity-title">Research activity</h2>
      <a href="${publicationsPath}">All publications ${icon("arrow")}</a>
    </div>
    ${figureBand([
      [count(figures.total), "Publications", monthlyRate(figures.months, today) || dates],
      [count(figures.roots.length), "Institutions", `${count(figures.institutions.length)} schools, centers and sites`],
      [percent(figures.open, figures.total), "Open access", `${count(figures.open)} free to read`],
      [count(figures.journals), "Journals", figures.venues[0] ? `led by ${html(venueBars(figures, 1)[0].name)}` : ""],
    ])}
    ${chart ? `<div class="home-pulse"><h3>Publications by month</h3>${chart}${outside > 0 ? `<p class="chart-note">Each column is a month of publication dates. ${count(outside)} with earlier, later or year-only dates are not shown.</p>` : ""}</div>` : ""}
    <div class="home-split">
      ${recent.length ? `<section aria-labelledby="home-recent-title"><div class="home-sub-head"><h3 id="home-recent-title">Recently published</h3><a href="/discover/new">What’s new ${icon("arrow")}</a></div>${renderListingCards(recent, catalog)}</section>` : ""}
      ${terms.length ? `<section class="home-subjects" aria-labelledby="home-subjects-title"><div class="home-sub-head"><h3 id="home-subjects-title">Most-studied subjects this past year</h3></div>
        <ul class="subject-list">${terms
          .map((term) => `<li><a href="${html(`${publicationsPath}&q=${encodeURIComponent(term.value)}${since ? `&date_from=${since}` : ""}`)}">${html(term.value)}</a>&nbsp;<span>${count(term.n)}</span></li>`)
          .join("")}</ul>
        <p class="chart-note">Subject headings on publications dated since ${html(partialDateText(since) || "last year")}, leaving out general headings such as age groups and study designs. Each opens a search for its words.</p>
        <p class="home-more"><a href="${connectionsPath}">What counties and institutions share ${icon("arrow")}</a></p></section>` : ""}
    </div>
  </section>`;
}

/** A square table of shared publications: darker cells share more. The scale is logarithmic. */
function matrix(ids: string[], label: (id: string) => string, link: (id: string) => string, pairs: Map<string, number>, name: string) {
  const most = Math.max(1, ...ids.flatMap((a) => ids.map((b) => pairs.get([a, b].sort().join("|")) ?? 0)));
  const head = ids.map((id) => `<th scope="col"><a href="${html(link(id))}">${html(label(id))}</a></th>`).join("");
  const body = ids
    .map(
      (row) =>
        `<tr><th scope="row"><a href="${html(link(row))}">${html(label(row))}</a></th>${ids
          .map((column) => {
            if (row === column) return '<td class="is-self"></td>';
            const n = pairs.get([row, column].sort().join("|")) ?? 0;
            const level = n ? Math.max(0.06, Math.log(n + 1) / Math.log(most + 1)) : 0;
            return `<td style="--level:${(level * 100).toFixed(1)}%"${level > 0.6 ? ' class="is-high"' : ""}>${n ? count(n) : '<span aria-label="None">·</span>'}</td>`;
          })
          .join("")}</tr>`,
    )
    .join("");
  return `<div class="matrix-scroll" tabindex="0" role="region" aria-label="${html(name)}"><table class="matrix"><caption class="sr-only">${html(name)}</caption><thead><tr><td></td>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

const countyShort: Record<string, string> = { Philadelphia: "Phila.", Montgomery: "Montg.", Burlington: "Burl.", Gloucester: "Glouc." };

/** What the region's counties and institutions share: publications that name more than one of them. */
export function renderConnections(figures: PublicationFigures, names: Names, bridging: Listing[], catalog: DirectoryCatalog) {
  const countyIds = counties.map((county) => facetSlug(county.name));
  const rootIds = figures.roots.slice(0, 9).map((row) => row.value);
  const shares = [...figures.topicLocated]
    .map(([value, located]) => ({ value, name: names.topic(value), share: located >= 20 ? (figures.topicMulti.get(value) ?? 0) / located : 0 }))
    .filter((row) => row.share > 0 && healthTopic(row.name))
    .sort((a, b) => b.share - a.share)
    .slice(0, 10);
  const largest = [...figures.countyPairs].sort((a, b) => b[1] - a[1])[0];
  const pairName = (key: string) => key.split("|").map((slug) => names.county(slug)).join(" and ");
  return `<div class="frame page connections-page">
    <header class="entity-head"><nav class="breadcrumb" aria-label="Breadcrumb"><a href="${browsePath}">Directory</a></nav>
      <h1>Connections</h1>
      <p class="lede">What the nine counties and their institutions share: publications that name more than one of them.</p>
    </header>
    ${figureBand([
      [count(figures.multi), "Cross-county publications", `${percent(figures.multi, figures.located)} of those that name a county`],
      ...(largest ? [[count(largest[1]), "Closest pair of counties", html(pairName(largest[0]))] as Figure] : []),
    ])}
    <section class="connections-block" aria-labelledby="connections-counties">
      <h2 id="connections-counties">Publications shared between counties</h2>
      <p class="section-note">Each figure counts the publications that name institutions or sites in both counties.</p>
      ${matrix(countyIds, (id) => countyShort[names.county(id)] ?? names.county(id), (id) => entityHref("county", id), figures.countyPairs, "Publications shared between each pair of counties")}
    </section>
    ${shares.length ? `<section class="connections-block" aria-labelledby="connections-topics">
      <h2 id="connections-topics">Topics that cross county lines</h2>
      <p class="section-note">The share of each topic’s publications that name two or more counties.</p>
      ${barList("Share of publications", shares.map((row) => ({ name: row.name, n: row.share, shown: `${(row.share * 100).toFixed(1)}%`, href: entityHref("topic", row.value) }))).replace('class="bar-list"', 'class="bar-list is-wide"')}
    </section>` : ""}
    ${rootIds.length > 1 ? `<section class="connections-block" aria-labelledby="connections-institutions">
      <h2 id="connections-institutions">Publications shared between institutions</h2>
      <p class="section-note">The nine institutions with the most publications, and how many each pair appears on together. A school or hospital counts toward its university or health system. The directory records institutions, not people.</p>
      ${matrix(rootIds, (id) => names.institution(id), (id) => entityHref("institution", id), figures.rootPairs, "Publications shared between each pair of institutions")}
    </section>` : ""}
    ${bridging.length ? `<section class="connections-block" aria-labelledby="connections-recent">
      <h2 id="connections-recent">Recent work across three or more counties</h2>
      ${renderListingCards(bridging, catalog)}
    </section>` : ""}
  </div>`;
}

/** The listings behind "Recent work across three or more counties", newest first. */
export async function bridgingListings(db: ResearchDb, ids: string[]): Promise<Listing[]> {
  if (!ids.length) return [];
  const found = await rows<{ id: string; kind: Listing["kind"]; record: string }>(
    db,
    "SELECT id,kind,record FROM research_visible WHERE id IN (SELECT value FROM json_each(?))",
    JSON.stringify(ids),
  );
  return found
    .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
    .map((row) => ({ kind: row.kind, record: JSON.parse(row.record) }) as Listing);
}
