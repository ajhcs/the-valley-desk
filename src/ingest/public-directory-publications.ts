import { browsePath, counties } from "./public-directory-data";
import { barList, entityHref, type Bar, type Names } from "./public-directory-entity";
import { icon } from "./public-directory-icons";
import { facetSlug, pageLinks, pageNumber, renderListingCards, rows, type Listing, type ResearchDb } from "./public-directory-research";
import { count, healthTopic, html, partialDateText } from "./public-directory-ui";
import type { DirectoryCatalog } from "./public-directory-data";

export const connectionsPath = "/discover/connections";
type PairField = "county" | "institution";
export function pairPath(field: PairField, left: string, right: string) {
  const [a, b] = [left, right].sort();
  return connectionsPath + "?" + new URLSearchParams({ pair: field, left: a, right: b });
}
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
  /** Older summaries without membership evidence cannot safely adjust for removals. */
  pairCountsPending?: boolean;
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
  home: ["county-pair", "term", "term-since"],
  landing: ["open", "multi", "journals", "month", "venue", "topic", "root"],
  filters: ["open", "year", "topic", "institution", "county"],
  connections: ["multi", "located", "county", "county-pair", "root", "root-pair", "topic-multi", "topic-located", "bridge"],
} as const;

// Apply pending withdrawals only to affected pairs. A second visible version of a
// work can keep the pair alive. Cross joins keep the small removal list outermost.
const pairWithdrawals = `WITH affected AS (
  SELECT field,value,other,group_id FROM publication_removals r
  CROSS JOIN research_summary_shared_publications p ON p.left_id=r.id
  UNION
  SELECT field,value,other,group_id FROM publication_removals r
  CROSS JOIN research_summary_shared_publications p ON p.right_id=r.id
), withdrawn AS (
  SELECT field,value,other,count(*) n FROM affected a
  WHERE NOT EXISTS (
    SELECT 1 FROM research_summary_shared_publications p
    JOIN research_visible l ON l.id=p.left_id
    JOIN research_visible r ON r.id=p.right_id AND r.group_id=l.group_id
    WHERE p.field=a.field AND p.value=a.value AND p.other=a.other AND p.group_id=a.group_id)
  GROUP BY field,value,other)`;

/**
 * Publication figures written by ops/research-summary.sql. Returns nothing while that table is
 * missing or mid-refresh, and the pages then leave these sections out. The total is written last.
 */
export async function publicationFigures(db: ResearchDb, fields: readonly string[]): Promise<PublicationFigures | undefined> {
  let found: { field: string; value: string; other: string; n: number }[];
  let pairCountsPending = false;
  try {
    const wanted = ["total", ...fields];
    const read = (pairs: boolean) => rows<(typeof found)[number]>(
      db,
      `${pairs ? pairWithdrawals : ""}
       SELECT s.field,s.value,s.other,${pairs ? "s.n-coalesce(w.n,0)" : "s.n"} AS n
       FROM research_summary_publications s ${pairs ? "LEFT JOIN withdrawn w USING(field,value,other)" : ""}
       WHERE s.field IN (${wanted.map(() => "?").join(",")}) ORDER BY s.field,n DESC,s.value,s.other`,
      ...wanted,
    );
    try {
      found = await read(wanted.includes("county-pair") || wanted.includes("root-pair"));
    } catch (error) {
      if (!/no such table.*research_summary_shared_publications/i.test(String(error))) throw error;
      // The old snapshot does not say which removals were already reflected in
      // each count. Preserve its links, then read only the selected pair live.
      const [removal] = await rows<{ id: string }>(db, "SELECT id FROM publication_removals LIMIT 1");
      pairCountsPending = !!removal;
      found = await read(false);
    }
  } catch {
    return undefined;
  }
  const of = (field: string) => found.filter((row) => row.field === field);
  const one = (field: string) => of(field)[0]?.n ?? 0;
  const list = (field: string) => of(field).map(({ value, n }) => ({ value, n }));
  const map = (field: string) => new Map(of(field).map((row) => [row.value, row.n]));
  const pairs = (field: string) => new Map(of(field).filter(row => row.n > 0).map((row) => [row.value + "|" + row.other, row.n]));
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
    pairCountsPending,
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
  const current = today.slice(0, 7);
  const partial = keys.at(-1) === current;
  const bars = keys
    .map((key, i) => `<i style="--v:${((values[i] / top) * 100).toFixed(2)}%"${key === current ? ' class="is-partial"' : ""}><b>${monthName(key).replace(/^(\w{3})\w*/, "$1")} · ${count(values[i])}${key === current ? " so far" : ""}</b></i>`)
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
    ${partial ? `<p class="mc-partial">${monthName(current)} is a partial month.</p>` : ""}
  </div>`;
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
  return `<section class="pub-overview" id="overview" aria-label="Publications at a glance">
    ${figureBand([
      [count(figures.total), "Publications", monthlyRate(figures.months, today)],
      [percent(figures.open, figures.total), "Open access", `${count(figures.open)} free to read`],
      [count(figures.multi), "Cross-county", "name two or more counties"],
      [count(figures.journals), "Journals", figures.venues[0] ? `led by ${html(venueBars(figures, 1)[0].name)}` : ""],
    ])}
    ${chart ? `<div class="pub-pulse"><h2>Publications by month</h2>${chart}</div>` : ""}
    <div class="pub-leaders">
      ${barList("Topics", topicBars(figures, names, 8))}
      <details class="pub-secondary" open><summary>Institutions</summary>${barList("Institutions", rootBars(figures, names, 8))}</details>
      <details class="pub-secondary" open><summary>Journals</summary>${barList("Journals", venueBars(figures, 8))}</details>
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

/** One pair of counties, with two routes into the same places. No extra queries on Home. */
export function homeSpotlight(figures: PublicationFigures | undefined, commons: boolean) {
  const pending = figures?.pairCountsPending;
  const pair = figures && !pending ? [...figures.countyPairs].sort(([a, n], [b, m]) => m - n || a.localeCompare(b))[0] : undefined;
  const [a, b] = pair?.[0].split("|") ?? [];
  const left = counties.find(c => facetSlug(c.name) === a);
  const right = counties.find(c => facetSlug(c.name) === b);
  const finding = pair && left && right && pair[1] > 0;
  if (!finding && !commons && !pending) return "";
  const first = finding ? left : counties.find(c => c.name === "Camden")!;
  const second = finding ? right : counties.find(c => c.name === "Philadelphia")!;
  const comparison = `/discover/data?view=comparisons&compare=health-care-jobs&left=${first.fips}&right=${second.fips}`;
  return `<section class="home-spotlight" aria-label="Across county lines">
    ${finding ? `<div>
      <div class="home-section-head"><h2>Across county lines</h2><a href="${connectionsPath}">Connections ${icon("arrow")}</a></div>
      <p><a href="${html(pairPath("county", a, b))}">${count(pair[1])} ${pair[1] === 1 ? "publication names" : "publications name"} both ${first.name} and ${second.name} counties ${icon("arrow")}</a></p>
    </div>` : pending ? `<div>
      <div class="home-section-head"><h2>Across county lines</h2></div>
      <p><a href="${connectionsPath}">View shared publications by county and institution ${icon("arrow")}</a></p>
    </div>` : ""}
    ${commons ? `<div>
      <div class="home-section-head"><h2>Data Commons</h2><a href="/discover/data?view=explore">All nine counties ${icon("arrow")}</a></div>
      <p><a href="${html(comparison)}">Compare private health care and social assistance jobs in ${first.name} and ${second.name} ${icon("arrow")}</a></p>
    </div>` : ""}
  </section>`;
}

/** The newest publications and the subjects most often named in the past year. */
export function homeActivity(
  figures: PublicationFigures,
  { recent, catalog }: { recent: Listing[]; catalog: DirectoryCatalog },
) {
  const since = figures.termSince;
  // Older snapshots have one row per spelling. Affected totals cannot be safely added until
  // the next summary refresh counts the distinct works, so omit those subjects in the interim.
  const labels = figures.terms.map(term => term.value.trim().toLowerCase());
  const terms = figures.terms.filter((_, i) => !generalTerms.has(labels[i]) && labels.indexOf(labels[i]) === labels.lastIndexOf(labels[i])).slice(0, 10);
  const most = Math.max(1, ...terms.map((term) => term.n));
  return `<section class="home-activity" aria-labelledby="home-activity-title">
    <h2 id="home-activity-title" class="sr-only">Research activity</h2>
    <div class="home-split">
      ${recent.length ? `<section aria-labelledby="home-recent-title"><div class="home-section-head"><h3 id="home-recent-title">Recently published</h3><a href="/discover/new">What’s new ${icon("arrow")}</a></div>${renderListingCards(recent, catalog)}</section>` : ""}
      ${terms.length ? `<section class="home-subjects tally" aria-labelledby="home-subjects-title"><div class="home-section-head"><h3 id="home-subjects-title">Most studied since ${html(partialDateText(since.slice(0, 7)) || "last year")}</h3><a href="${connectionsPath}">Connections ${icon("arrow")}</a></div>
        <ul class="subject-list">${terms
          .map((term) => `<li style="--share:${Math.round((term.n / most) * 1000) / 10}%"><a href="${html(`${publicationsPath}&q=${encodeURIComponent(term.value)}${since ? `&date_from=${since}` : ""}`)}">${html(term.value)}</a>&nbsp;<span>${count(term.n)}</span></li>`)
          .join("")}</ul></section>` : ""}
    </div>
  </section>`;
}

function pairLabel(field: PairField, id: string, names: Names) {
  return field === "county" ? names.county(id) + " County" : names.institution(id);
}

const publicationCount = (n: number) => count(n) + (n === 1 ? " shared publication" : " shared publications");

/**
 * Only needed between a Worker update and the next scheduled summary refresh. Older
 * summaries store pair counts alone. Recreate just the selected pair from visible records.
 */
function legacyPair(field: PairField) {
  if (field === "county") return `
    SELECT v.id left_id,v.id right_id FROM research_facets l
    JOIN research_facets r ON r.id=l.id AND r.field='county' AND r.value=?
    JOIN research_visible v ON v.id=l.id AND v.kind='publication'
    WHERE l.field='county' AND l.value=?`;
  return `
    WITH roots AS (
      SELECT id,CASE coalesce(json_extract(record,'$.parent'),id)
        WHEN 'penn-medicine' THEN 'upenn' WHEN 'jefferson-health' THEN 'thomas-jefferson-university'
        WHEN 'temple-health' THEN 'temple-university' ELSE coalesce(json_extract(record,'$.parent'),id) END root
      FROM research_institutions),
    members AS MATERIALIZED (
      SELECT DISTINCT v.id,v.group_id,r.root FROM roots r
      JOIN research_facets f ON f.field='institution' AND f.value=r.id
      JOIN research_visible v ON v.id=f.id AND v.kind='publication'
      WHERE r.root IN (?,?))
    SELECT a.id left_id,b.id right_id FROM members a
    JOIN members b ON a.group_id=b.group_id AND a.root<b.root`;
}

/** Both views count distinct works. Recheck both versions before choosing one to show. */
async function pairPage(db: ResearchDb, field: PairField, left: string, right: string, page: number) {
  const read = (source: string, ...args: string[]) => rows<{ id: string; total: number }>(db, `
    WITH matches AS (${source}),
    works AS (
      SELECT a.group_id,
        coalesce(max(CASE WHEN a.id=a.group_id THEN a.id WHEN b.id=a.group_id THEN b.id END),min(a.id)) id
      FROM matches m
      JOIN research_visible a ON a.id=m.left_id AND a.kind='publication'
      JOIN research_visible b ON b.id=m.right_id AND b.kind='publication' AND b.group_id=a.group_id
      GROUP BY a.group_id)
    SELECT w.id,count(*) OVER () total FROM works w JOIN research_listings l ON l.id=w.id
    ORDER BY l.activity DESC,w.id LIMIT 24 OFFSET ?`, ...args, (page - 1) * 24);
  try {
    return await read("SELECT left_id,right_id FROM research_summary_shared_publications WHERE field=? AND value=? AND other=?",
      field === "county" ? "county-pair" : "root-pair", left, right);
  } catch (error) {
    if (!/no such table.*research_summary_shared_publications/i.test(String(error))) throw error;
    return read(legacyPair(field), left, right);
  }
}

export async function sharedPublications(
  db: ResearchDb, figures: PublicationFigures, params: URLSearchParams, names: Names, catalog: DirectoryCatalog,
) {
  const field = params.get("pair");
  if (field !== "county" && field !== "institution") return;
  const [left, right] = [params.get("left") ?? "", params.get("right") ?? ""].sort();
  const pairs = field === "county" ? figures.countyPairs : figures.rootPairs;
  if (!left || !right || left.includes("|") || right.includes("|") || !pairs.has(left + "|" + right)) return;
  const page = pageNumber(params);
  const works = await pairPage(db, field, left, right, page);
  if (page > 1 && !works.length) return;
  const total = works[0]?.total ?? 0;
  const items = await bridgingListings(db, works.map(row => row.id));
  const title = pairLabel(field, left, names) + " and " + pairLabel(field, right, names);
  const definition = field === "county"
    ? "Each work names institutions or sites in both counties on the same publication record."
    : "Each work names both institutions across its publication records. Schools and hospitals count toward their university or health system.";
  const summary = publicationCount(total) + ". " + definition + " A preprint and its journal version count once.";
  const href = pairPath(field, left, right);
  const back = field === "county" ? "#connections-counties" : "#connections-institutions";
  const content = `<div class="frame page connections-page">
    <header class="entity-head pair-heading">
      <nav class="breadcrumb" aria-label="Breadcrumb"><a href="${connectionsPath + back}">Connections</a></nav>
      <h1>${html(title)}</h1>
      <p class="pair-total">${publicationCount(total)}</p>
      <p class="section-note">${definition} A preprint and its journal version count once.</p>
      <div class="pair-actions"><a href="${connectionsPath + back}">Back to the matrix</a><button type="button" data-copy-url>Copy link</button></div>
    </header>
    ${items.length ? renderListingCards(items, catalog) : "<p>No shared publications are currently available.</p>"}
    ${pageLinks(connectionsPath, new URLSearchParams({ pair: field, left, right }), page, Math.ceil(total / 24))}
  </div>`;
  return { title, summary, content, canonical: href + (page > 1 ? "&page=" + page : "") };
}

/** A square table of shared publications: darker cells share more. The scale is logarithmic. */
function matrix(ids: string[], label: (id: string) => string, link: (id: string) => string, pairs: Map<string, number>, name: string, field: PairField, names: Names, pending = false) {
  const most = Math.max(1, ...ids.flatMap((a) => ids.map((b) => pairs.get([a, b].sort().join("|")) ?? 0)));
  const head = ids.map((id) => `<th scope="col"><a href="${html(link(id))}">${html(label(id))}</a></th>`).join("");
  const body = ids
    .map(
      (row) =>
        `<tr><th scope="row"><a href="${html(link(row))}">${html(label(row))}</a></th>${ids
          .map((column) => {
            if (row === column) return '<td class="is-self"></td>';
            const n = pairs.get([row, column].sort().join("|")) ?? 0;
            if (pending) {
              const label = html(`View shared publications · ${pairLabel(field, row, names)} and ${pairLabel(field, column, names)}`);
              return n ? `<td><a href="${html(pairPath(field, row, column))}" data-shared aria-label="${label}">View</a></td>` : "<td></td>";
            }
            const level = n ? Math.max(0.06, Math.log(n + 1) / Math.log(most + 1)) : 0;
            const description = html(`${pairLabel(field, row, names)} and ${pairLabel(field, column, names)} · ${publicationCount(n)}`);
            const cell = n
              ? `<a href="${html(pairPath(field, row, column))}" data-shared aria-label="${description}">${count(n)}</a>`
              : `<span data-shared role="img" aria-label="${description}">·</span>`;
            return `<td style="--level:${(level * 100).toFixed(1)}%"${level > 0.6 ? ' class="is-high"' : ""}>${cell}</td>`;
          })
          .join("")}</tr>`,
    )
    .join("");
  return `<div class="matrix-panel is-${field}"><p class="pair-note">${pending ? "Select View to see the current publications for that pair." : "Select a number to see the publications for that pair."}</p><div class="matrix-scroll" tabindex="0" role="region" aria-label="${html(name)}"><table class="matrix"><caption class="sr-only">${html(name)}</caption><thead><tr><td></td>${head}</tr></thead><tbody>${body}</tbody></table></div></div>`;
}

const countyShort: Record<string, string> = { Philadelphia: "Phila.", Montgomery: "Montg.", Burlington: "Burl.", Gloucester: "Glouc." };

/** A server-rendered selection makes the ranking addressable without JavaScript. */
function partnerRanking(ids: string[], names: Names, pairs: Map<string, number>, selected: string | null) {
  const id = selected && ids.includes(selected) ? selected : ids[0];
  const options = ids.map(value => `<option value="${html(value)}"${value === id ? " selected" : ""}>${html(names.institution(value))}</option>`);
  const ranked = ids.filter(value => value !== id).map(value => ({
    name: names.institution(value),
    n: pairs.get([id, value].sort().join("|")) ?? 0,
    href: pairPath("institution", id, value),
  })).filter(row => row.n).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  return `<div class="partner-rank">
    <form method="get" action="${connectionsPath}#connections-institutions">
      <label for="partner">Show partners for</label>
      <select id="partner" name="partner">${options.join("")}</select>
      <button class="button secondary" type="submit">Show partners</button>
    </form>
    ${barList("Partners · shared publications", ranked) || `<p>No shared publications with the other institutions shown.</p>`}
  </div>`;
}

/** What the region's counties and institutions share: publications that name more than one of them. */
export function renderConnections(figures: PublicationFigures, names: Names, bridging: Listing[], catalog: DirectoryCatalog, selected: string | null = null) {
  const countyIds = counties.map((county) => facetSlug(county.name));
  const rootIds = figures.roots.slice(0, 12).map((row) => row.value);
  const pending = figures.pairCountsPending;
  if (pending) rootIds.sort((a, b) => names.institution(a).localeCompare(names.institution(b)));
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
      <p class="lede">These publications name more than one county or institution in the region. A preprint and its journal version count once.</p>
    </header>
    ${pending ? '<p class="section-note">Pair counts are being refreshed. Open a pair to see the current count and publications.</p>' : figureBand([
      [count(figures.multi), "Cross-county publications", `${percent(figures.multi, figures.located)} of those that name a county`],
      ...(largest ? [[count(largest[1]), "Closest pair of counties", `<a href="${html(pairPath("county", largest[0].split("|")[0], largest[0].split("|")[1]))}">${html(pairName(largest[0]))}</a>`] as Figure] : []),
    ])}
    <section class="connections-block" aria-labelledby="connections-counties">
      <h2 id="connections-counties">Publications shared between counties</h2>
      <p class="section-note">${pending ? "Each pair opens publications naming institutions or sites in both counties." : "Each figure counts the publications that name institutions or sites in both counties."}</p>
      ${matrix(countyIds, (id) => countyShort[names.county(id)] ?? names.county(id), (id) => entityHref("county", id), figures.countyPairs, "Publications shared between each pair of counties", "county", names, pending)}
    </section>
    ${!pending && shares.length ? `<section class="connections-block" aria-labelledby="connections-topics">
      <h2 id="connections-topics">Topics that cross county lines</h2>
      <p class="section-note">The share of each topic’s publications that name two or more counties.</p>
      ${barList("Share of publications", shares.map((row) => ({ name: row.name, n: row.share, shown: `${(row.share * 100).toFixed(1)}%`, href: entityHref("topic", row.value) }))).replace('class="bar-list"', 'class="bar-list is-wide"')}
    </section>` : ""}
    ${rootIds.length > 1 ? `<section class="connections-block" aria-labelledby="connections-institutions">
      <h2 id="connections-institutions">Publications shared between institutions</h2>
      <p class="section-note">${pending ? "" : `Choose one of the ${rootIds.length} institutions with the most publications to rank its partners. `}Both sides include affiliated schools and hospitals grouped under their university or health system.</p>
      ${pending ? "" : partnerRanking(rootIds, names, figures.rootPairs, selected)}
      ${matrix(rootIds, (id) => names.institution(id), (id) => entityHref("institution", id), figures.rootPairs, "Publications shared between each pair of institutions", "institution", names, pending)}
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
