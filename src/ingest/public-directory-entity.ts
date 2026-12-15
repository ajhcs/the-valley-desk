import { regionalDataPath } from "./regional-data-contract";
import { countyGlyph } from "./public-directory-glyph";
import { counties } from "./public-directory-data";
import {
  dataCommonsPath,
  facetSlug,
  rows,
  topicPath,
  type Institution,
  type ListingKind,
  type Options,
  type ResearchDb,
} from "./public-directory-research";
import { count, externalLink, healthTopic, html, ledgerKinds, otherTopic, otherTopicSlug, partialDate, timestamp, type LedgerEntry } from "./public-directory-ui";

export type ScopeField = "institution" | "topic" | "county";
type Tally = { value: string; n: number };
export type DirectorySummary = {
  kinds: Partial<Record<ListingKind, { works: number; first: string | null; last: string | null; added: string | null }>>;
  facets: Record<ScopeField, Tally[]>;
};

/**
 * Counts for a whole directory or one institution, topic or county. Removed listings are
 * excluded through research_visible, and a preprint with its journal version counts once.
 */
export async function summarize(db: ResearchDb, scope?: { field: ScopeField; value: string }): Promise<DirectorySummary> {
  return (await storedSummary(db, scope)) ?? countSummary(db, scope);
}

type KindRow = { kind: ListingKind; works: number; first: string | null; last: string | null; added: string | null };
type TallyRow = { field: ScopeField; value: string; n: number };

function summaryOf(kinds: KindRow[], tallies: TallyRow[], scope?: { field: ScopeField; value: string }): DirectorySummary {
  const facets: DirectorySummary["facets"] = { institution: [], topic: [], county: [] };
  for (const row of tallies) if (!(scope && row.field === scope.field && row.value === scope.value)) facets[row.field].push(row);
  return { kinds: Object.fromEntries(kinds.map(({ kind, ...rest }) => [kind, rest])), facets };
}

/**
 * Counts written by ops/research-summary.sql after an import. Returns nothing while those tables
 * are missing or mid-refresh, so the caller counts directly. The whole-directory row is written
 * last and marks a finished refresh.
 */
async function storedSummary(db: ResearchDb, scope?: { field: ScopeField; value: string }) {
  const key = [scope?.field ?? "", scope?.value ?? ""];
  try {
    const [state] = await rows<{ visible: number; refreshed: number; regional_visible: number; regional_refreshed: number }>(db, "SELECT EXISTS(SELECT 1 FROM research_visible WHERE kind='dataset') visible,coalesce((SELECT CAST(first AS INTEGER) FROM research_summary_kinds WHERE scope_field='visibility' AND kind='dataset'),0) refreshed,EXISTS(SELECT 1 FROM research_visible WHERE kind='regional-data') regional_visible,coalesce((SELECT CAST(first AS INTEGER) FROM research_summary_kinds WHERE scope_field='visibility' AND kind='regional-data'),0) regional_refreshed");
    if (state.visible && !state.refreshed) return undefined;
    if (state.regional_visible !== state.regional_refreshed) return undefined;
    const withoutDatasets = !state.visible && !!state.refreshed;
    const kinds = await rows<KindRow & { ready: number }>(
      db,
      "SELECT kind,works,first,last,added,EXISTS(SELECT 1 FROM research_summary_kinds WHERE scope_field='' AND scope_value='') ready FROM research_summary_kinds WHERE scope_field=? AND scope_value=?",
      ...key,
    );
    if (!kinds.length || !kinds[0].ready) return undefined;
    const tallies = await rows<TallyRow>(
      db,
      `SELECT field,value,n FROM ${withoutDatasets ? "research_summary_facets_without_datasets" : "research_summary_facets"} WHERE scope_field=? AND scope_value=? ORDER BY n DESC,value`,
      ...key,
    );
    return summaryOf(kinds.filter((row) => !withoutDatasets || row.kind !== "dataset").map(({ ready: _ready, ...row }) => row), tallies, scope);
  } catch {
    return undefined;
  }
}

export type KindBreakdown = Record<ScopeField, Map<string, Map<ListingKind, number>>>;

/**
 * Works of each visible kind in every county, topic and institution. The stored rows are used only
 * when the whole-directory summary they belong to is finished and covers the kinds now visible.
 */
export async function kindBreakdown(db: ResearchDb, summary: DirectorySummary): Promise<KindBreakdown> {
  type Cell = { field: ScopeField; value: string; kind: ListingKind; n: number };
  let cells: Cell[] = [];
  if (await storedSummary(db)) {
    cells = await rows<Cell>(db, "SELECT scope_field field,scope_value value,kind,works n FROM research_summary_kinds WHERE scope_field IN ('county','topic','institution')").catch(() => []);
  }
  if (!cells.length) {
    cells = await rows<Cell>(db, "SELECT f.field,f.value,v.kind,count(DISTINCT v.group_id) n FROM research_facets f JOIN research_visible v ON v.id=f.id WHERE f.field IN ('institution','topic','county') GROUP BY f.field,f.value,v.kind");
  }
  const out: KindBreakdown = { institution: new Map(), topic: new Map(), county: new Map() };
  for (const { field, value, kind, n } of cells) {
    if (!n || !summary.kinds[kind]) continue;
    if (!out[field].has(value)) out[field].set(value, new Map());
    out[field].get(value)!.set(kind, n);
  }
  return out;
}

async function countSummary(db: ResearchDb, scope?: { field: ScopeField; value: string }): Promise<DirectorySummary> {
  const within = scope ? " AND v.id IN (SELECT id FROM research_facets WHERE field=? AND value=?)" : "";
  const args = scope ? [scope.field, scope.value] : [];
  const kinds = await rows<{ kind: ListingKind; works: number; first: string | null; last: string | null; added: string | null }>(
    db,
    "SELECT kind,count(DISTINCT group_id) works,min(nullif(activity,'')) first,max(nullif(activity,'')) last,max(nullif(added,'')) added FROM research_visible v WHERE 1=1" +
      within +
      " GROUP BY kind",
    ...args,
  );
  const tallies = await rows<{ field: ScopeField; value: string; n: number }>(
    db,
    "SELECT f.field,f.value,count(DISTINCT v.group_id) n FROM research_facets f JOIN research_visible v ON v.id=f.id WHERE f.field IN ('institution','topic','county')" +
      within +
      " GROUP BY f.field,f.value ORDER BY n DESC,f.value",
    ...args,
  );
  return summaryOf(kinds, tallies, scope);
}

export type Names = {
  institution: (id: string) => string;
  topic: (slug: string) => string;
  county: (slug: string) => string;
};
export function namesFor(refs: Institution[], options: Options): Names {
  return {
    institution: (id) => refs.find((r) => r.id === id)?.name ?? options.institution.get(id) ?? id,
    topic: (slug) => options.topic.get(slug) ?? (slug === otherTopicSlug ? otherTopic : slug.replaceAll("-", " ").replace(/^./, c => c.toUpperCase())),
    county: (slug) => counties.find((c) => facetSlug(c.name) === slug)?.name ?? slug,
  };
}
export const entityHref = (field: ScopeField, value: string) =>
  field === "topic" ? topicPath(value) : `/discover/${field}/${encodeURIComponent(value)}`;

const list = (items: string[]) =>
  items.length < 3 ? items.join(" and ") : items.slice(0, -1).join(", ") + " and " + items.at(-1);
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

export function kindPhrase(summary: DirectorySummary) {
  const pubs = summary.kinds.publication?.works ?? 0;
  const projects = summary.kinds.project?.works ?? 0;
  const studies = summary.kinds.study?.works ?? 0;
  const datasets = summary.kinds.dataset?.works ?? 0;
  return list(
    [
      pubs ? plural(pubs, "publication", "publications") : "",
      projects ? plural(projects, "research software project", "research software projects") : "",
      studies ? plural(studies, "clinical study", "clinical studies") : "",
      datasets ? plural(datasets, "dataset", "datasets") : "",
      summary.kinds["regional-data"]?.works ? plural(summary.kinds["regional-data"]!.works, "regional data record", "regional data records") : "",
    ].filter(Boolean),
  );
}

function tallyText(rows: Tally[], field: ScopeField, names: Names, links: boolean, limit = 3) {
  return list(
    rows
      .filter((r) => field !== "topic" || healthTopic(names.topic(r.value)))
      .slice(0, limit)
      .map((r) => {
        const name = field === "county" ? names.county(r.value) + " County" : names[field](r.value);
        return (links ? `<a href="${html(entityHref(field, r.value))}">${html(name)}</a>` : name) + ` (${count(r.n)})`;
      }),
  );
}

/**
 * Plain sentences that answer what the directory holds for an entity. Every figure is computed
 * from the summary. Returns HTML for the page and text for the meta description.
 */
export function entitySentences(
  field: ScopeField | undefined,
  name: string,
  summary: DirectorySummary,
  names: Names,
) {
  const what = kindPhrase(summary) || "no listings";
  const opening =
    field === "institution"
      ? `${name} has ${what} listed in the directory.`
      : field === "topic"
        ? `The directory lists ${what} on ${name.toLowerCase()} connected to the Delaware Valley.`
        : field === "county"
          ? `The directory lists ${what} with a recorded connection to ${name}.`
          : `The directory lists ${what} connected to the nine-county Delaware Valley.`;
  const sentences = (links: boolean) => {
    const parts = [opening];
    if (field !== "topic" && summary.facets.topic.length)
      parts.push(`The largest topics are ${tallyText(summary.facets.topic, "topic", names, links)}.`);
    if (field !== "institution" && summary.facets.institution.length)
      parts.push(`The most listings come from ${tallyText(summary.facets.institution, "institution", names, links)}.`);
    if (field === "institution" && summary.facets.county.length)
      parts.push(`The most listings record ${tallyText(summary.facets.county, "county", names, links)}.`);
    return parts;
  };
  return { html: sentences(true).join(" "), text: sentences(false).join(" "), opening };
}

function tallyList(heading: string, rows: Tally[], field: ScopeField, names: Names, limit = 12) {
  const shown = rows.filter((r) => field !== "topic" || healthTopic(names.topic(r.value))).slice(0, limit);
  if (!shown.length) return "";
  return `<section class="tally"><h2>${heading}</h2><ul>${shown
    .map(
      (r) =>
        `<li><a href="${html(entityHref(field, r.value))}">${html(field === "county" ? names.county(r.value) + " County" : names[field](r.value))}</a><span>${count(r.n)}</span></li>`,
    )
    .join("")}</ul></section>`;
}

export function asOf(now: Date) {
  return `<p class="as-of">Counted ${timestamp(now.toISOString().slice(0, 10))} from listings that meet the <a href="/discover/methodology">inclusion rule</a>, not a complete record of regional research.</p>`;
}

const kindParam = (kind: string) => (kind === "dataset" || kind === "regional-data" ? "/discover/datasets?kind=" + kind : "/discover/works?kind=" + kind);

/** The summary's counts as ledger entries. Within a scope each cell opens that kind filtered to the scope. */
export function summaryLedger(summary: DirectorySummary, scope?: { field: ScopeField; value: string }): LedgerEntry[] {
  return ledgerKinds
    .map(([kind]) => ({
      kind,
      n: summary.kinds[kind]?.works ?? 0,
      href: kindParam(kind) + (scope ? `&${scope.field}=${encodeURIComponent(scope.value)}` : ""),
    }))
    .filter((entry) => entry.n);
}

const orgTypes: Record<string, string> = {
  university: "CollegeOrUniversity",
  "hospital or health system": "MedicalOrganization",
  "research institute": "ResearchOrganization",
  company: "Corporation",
  nonprofit: "NGO",
  government: "GovernmentOrganization",
};
type FullInstitution = Institution & {
  kind?: string;
  parent?: string | null;
  ror?: string | null;
  homepage?: string | null;
};
const kindLabels: Record<string, string> = {
  university: "University or college",
  "hospital or health system": "Hospital or health system",
  "research institute": "Research institute",
  company: "Company",
  nonprofit: "Nonprofit organization",
  government: "Government agency",
};

/** Schema.org Organization for a registry entry. Only registry fields are used. */
export function organizationSchema(ref: Institution | undefined, name: string, origin: string, refs: Institution[]) {
  const r = ref as FullInstitution | undefined;
  const parent = r?.parent ? refs.find((x) => x.id === r.parent) : undefined;
  const same = [r?.ror, r?.homepage].filter((v): v is string => !!v && /^https:\/\//.test(v));
  return {
    "@type": (r?.kind && orgTypes[r.kind]) || "Organization",
    name,
    ...(r?.homepage && /^https:\/\//.test(r.homepage) ? { url: r.homepage } : {}),
    ...(same.length ? { sameAs: same } : {}),
    ...(parent
      ? { parentOrganization: { "@type": "Organization", name: parent.name, url: origin + entityHref("institution", parent.id) } }
      : {}),
    ...(r?.sites.length
      ? {
          location: r.sites.map((s) => ({
            "@type": "Place",
            name: s.name,
            address: {
              "@type": "PostalAddress",
              addressLocality: s.place,
              ...(s.state ? { addressRegion: s.state } : {}),
              addressCountry: "US",
            },
          })),
        }
      : {}),
  };
}

export type Bar = { name: string; n: number; href?: string; shown?: string };
/** A counted list whose rules double as bars: each row's rule is as long as its share of the largest. */
export function barList(heading: string, bars: Bar[], note = "", level: "h2" | "h3" = "h3") {
  if (!bars.length) return "";
  const most = Math.max(1, ...bars.map((bar) => bar.n));
  return `<section class="bar-list"><${level}>${heading}</${level}><ul>${bars
    .map(
      (bar) =>
        `<li style="--share:${Math.round((bar.n / most) * 1000) / 10}%">${bar.href ? `<a href="${html(bar.href)}">${html(bar.name)}</a>` : `<span class="bar-name">${html(bar.name)}</span>`}<span class="bar-n">${bar.shown ?? count(bar.n)}</span></li>`,
    )
    .join("")}</ul>${note}</section>`;
}

/** Surface an actual local dataset from the topic, with the visibility switch applied. */
export async function relatedRegionalData(db: ResearchDb, topic: string) {
  const [dataset] = await rows<{ id: string; title: string }>(db,
    `SELECT v.id,v.title FROM research_visible v
     WHERE v.kind='regional-data' AND EXISTS (
       SELECT 1 FROM research_facets f WHERE f.field='topic' AND f.value=? AND f.id=v.id)
     ORDER BY v.activity DESC,v.title,v.id LIMIT 1`, topic);
  return dataset;
}

/** The numbers above search use the same scope and distinct works as the listing ledger. */
function profileHighlights(
  field: ScopeField, slug: string, summary: DirectorySummary, names: Names,
  partners: { partner: string; n: number }[], commons: boolean, dataset?: { id: string; title: string },
) {
  const scope = `&${field}=${encodeURIComponent(slug)}`;
  const works = (kind: ListingKind, one: string, many: string) => {
    const n = summary.kinds[kind]?.works;
    return n ? `<a href="${html(kindParam(kind) + scope)}">${plural(n, one, many)}</a>` : "";
  };
  if (field === "institution") {
    const publications = summary.kinds.publication;
    const latest = partialDate(publications?.last);
    const activity = publications?.works
      ? `<section class="profile-activity"><h2>Publication activity</h2>
          <p>${works("publication", "publication", "publications")}</p>
          ${latest ? `<p>Latest publication date · ${latest}</p>` : ""}
        </section>` : "";
    const ranked = barList("Frequent partners · shared works", partners.slice(0, 3).map(({ partner, n }) =>
      ({ name: names.institution(partner), n, href: entityHref("institution", partner) })),
      '<p class="profile-note">Publications, studies and datasets naming this institution directly. Partners outside its system are grouped by university or health system.</p>', "h2");
    return activity + ranked;
  }
  const ranked = barList(field === "county" ? "Leading institutions · works" : "Who works on this · distinct works",
    summary.facets.institution.slice(0, 3).map(({ value, n }) =>
      ({ name: names.institution(value), n, href: entityHref("institution", value) + `?${field}=${encodeURIComponent(slug)}` })), "", "h2");
  if (field === "county") return ranked;
  const data = [
    works("regional-data", "regional data record", "regional data records"),
    works("dataset", "research dataset", "research datasets"),
  ].filter(Boolean);
  const related = data.length || commons
    ? `<section class="profile-data"><h2>Related local data</h2>
        ${dataset ? `<p><a href="${html(regionalDataPath(dataset.id))}">${html(dataset.title)}</a></p>` : ""}
        ${data.map(link => `<p>${link}</p>`).join("")}
        ${commons ? `<p><a href="${dataCommonsPath}?view=measures&amp;q=${encodeURIComponent(names.topic(slug))}">Search the Data Commons</a></p>` : ""}
      </section>` : "";
  return ranked + related;
}

/** Header for an institution, topic or county landing page: plain answers, then the index. */
export function entityHeader(opts: {
  field: ScopeField;
  slug: string;
  name: string;
  ref?: Institution;
  refs: Institution[];
  summary: DirectorySummary;
  names: Names;
  now: Date;
  feed: string;
  commons?: boolean;
  partners?: { partner: string; n: number }[];
  dataset?: { id: string; title: string };
}) {
  const { field, slug, name, ref, refs, summary, names } = opts;
  const r = ref as FullInstitution | undefined;
  const county = field === "county" ? counties.find((c) => facetSlug(c.name) === slug) : undefined;
  const eyebrow =
    field === "institution"
      ? (r?.kind && kindLabels[r.kind]) || "Institution"
      : field === "topic"
        ? "Research topic"
        : county?.state === "NJ" ? "New Jersey" : "Pennsylvania";
  // A county's state is its eyebrow, so the heading needs only the county.
  const heading = county ? `${county.name} County` : name;
  const sentences = entitySentences(field, name, summary, names);
  const highlights = profileHighlights(field, slug, summary, names, opts.partners ?? [], !!opts.commons, opts.dataset);
  const local = ref && opts.commons && field === "institution"
    ? `<p class="entity-links"><a href="${dataCommonsPath}?view=coverage&amp;unit=institution&amp;q=${encodeURIComponent(ref.id)}">Research coverage in the Data Commons</a></p>`
    : county && opts.commons ? `<p class="entity-links"><a href="${dataCommonsPath}?view=explore&amp;county=${county.fips}&amp;chart=profile">${html(heading)} in the Data Commons</a> · <a href="${dataCommonsPath}?view=coverage&amp;unit=county&amp;county=${county.fips}">Research coverage</a></p>` : "";
  const parent = r?.parent ? refs.find((x) => x.id === r.parent) : undefined;
  const children = r ? refs.filter((x) => (x as FullInstitution).parent === r.id) : [];
  const sites =
    field === "institution"
      ? (ref?.sites ?? [])
      : field === "county"
        ? refs.flatMap((x) => x.sites.map((s) => ({ ...s, owner: x }))).filter((s) => facetSlug(s.county) === slug)
        : [];
  const related = [
    parent || children.length
      ? `<section class="tally sites"><h2>Related institutions</h2><ul>${parent ? `<li>Part of <a href="${html(entityHref("institution", parent.id))}">${html(parent.name)}</a></li>` : ""}${children
          .map((c) => `<li><a href="${html(entityHref("institution", c.id))}">${html(c.name)}</a></li>`)
          .join("")}</ul></section>`
      : "",
    field !== "institution" ? tallyList("Institutions", summary.facets.institution, "institution", names, 10) : "",
    field !== "topic" ? tallyList("Topics", summary.facets.topic, "topic", names) : "",
    field !== "county" ? tallyList("Counties", summary.facets.county, "county", names) : "",
    sites.length
      ? `<section class="tally sites"><h2>Regional sites</h2><ul>${sites
          .map(
            (s) =>
              `<li>${externalLink(s.source, s.name) || html(s.name)}<span>${html(s.place + ", " + s.county + " County")}${"owner" in s && field === "county" ? " · " + html((s.owner as Institution).name) : ""}</span></li>`,
          )
          .join("")}</ul></section>`
      : "",
  ].filter(Boolean);
  return {
    description: sentences.text,
    opening: sentences.opening,
    header: `<header class="entity-head profile-head profile-${field}">
      <div class="profile-name">
      ${county ? countyGlyph([county.name]) : ""}
      <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/discover/works" data-results-back>Directory</a></nav>
      <p class="eyebrow">${html(eyebrow)}</p>
      <h1>${html(heading)}</h1>
      ${Object.keys(summary.kinds).length ? "" : `<p class="lede">${html(sentences.opening)}</p>`}
      ${r?.homepage ? `<p class="entity-links">${externalLink(r.homepage, "Institution website ↗")}</p>` : ""}
      ${local}
      </div>
      ${highlights ? `<div class="profile-highlights">${highlights}</div>` : ""}
    </header>`,
    index: related.join(""),
  };
}

/** Index of every topic, institution and county with listings, for the home page and llms.txt. */
export function homeIndex(summary: DirectorySummary, names: Names) {
  const institutions = summary.facets.institution;
  return {
    topics: tallyList("Topics", summary.facets.topic, "topic", names, 20),
    counties: tallyList("Counties", summary.facets.county, "county", names, 9),
    institutions: institutions.length
      ? `<section class="tally tally-columns"><h2>Institutions <span class="muted">(${count(institutions.length)})</span></h2><ul>${institutions
          .map(
            (r) =>
              `<li><a href="${html(entityHref("institution", r.value))}">${html(names.institution(r.value))}</a><span>${count(r.n)}</span></li>`,
          )
          .join("")}</ul></section>`
      : "",
  };
}
