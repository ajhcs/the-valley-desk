import { softwareUseGuidance } from "./directory-use-guidance";
import { recordBack, recordSectionHeading, renderUseGuidance } from "./public-directory-ui";
import type { RetiredEditorialSection } from "../lib/editorial-retirement";
import {
  activityCutoff, apiPath, browsePath, counties, githubAccount, httpsUrl, lastActivity, methodPath, paperUrl, projectPapers, projectPath,
  type DirectoryCatalog, type DirectoryProject,
} from "./public-directory-data";
import { dataCommonsPath, datasetsPath, similarSection, type Listing } from "./public-directory-research";
import { renderDirectoryHome, type DirectoryHomeView } from "./public-directory-home";
import type { DirectorySummary } from "./public-directory-entity";
import { renderDirectoryResults, resultsHead } from "./public-directory-results";
import {
  contactLink, count, entityLink, externalLink, facetHref, feedbackBlock, html, kindIcon, labelDefinitions, projectCards,
  projectPlace, recordDetails, regionalLabel, timestamp,
} from "./public-directory-ui";
import { icon } from "./public-directory-icons";
import { impactPath, supportOpen, supportPath } from "./public-support-data";
import { measurementAttributes } from "./public-impact-traffic";
import { supportersBand } from "./public-support-band";
import { directoryAssetPath } from "./public-directory-assets";
import { countyGlyphShapes } from "./public-directory-glyph";
import { topicDefinitions, topicModel } from "./public-directory-topics";
import { repeatedName } from "./public-directory-software-names";

type DatasetCollections = "dataset" | "regional-data" | "both";
export type DirectoryView =
  | {
      kind: "research"; stylesheets?: string[]; scripts?: string[]; title: string; summary: string; path: string; content: string;
      /** Defaults to path. Filtered views name themselves and carry robots "noindex, follow". */
      canonical?: string; robots?: string; schema?: Record<string, unknown> | Record<string, unknown>[];
      datasetCollections?: DatasetCollections;
      breadcrumbs?: [string, string][]; meta?: string; feed?: { title: string; href: string }; ogType?: string;
    }
  | DirectoryHomeView
  | { kind: "results"; data: ReturnType<DirectoryCatalog["list"]>; noindex?: boolean }
  | { kind: "project"; linked?: {url:string;title:string}[]; mentions?: {url:string;title:string}[]; research?: Listing[]; project: DirectoryProject; related: ReturnType<DirectoryCatalog["related"]>; now: Date }
  | { kind: "methodology"; publications?: boolean; studies?: boolean; datasets?: boolean; regionalData?: boolean }
  | { kind: "retired"; section: RetiredEditorialSection }
  | { kind: "listing-removed" | "study-removed" | "dataset-removed" | "regional-data-removed" | "removed" | "not-found" }
  | { kind: "unavailable"; importing: boolean };

const siteName = "The Valley Desk";
const description = "Find and follow healthcare research connected to the nine-county Delaware Valley.";

/** What the request may show, so the masthead offers only the kinds a reader can open. A page rendered
 *  without it (support, suggest, error pages) offers software and the about page only. */
export type DirectoryNav = { publications?: boolean; studies?: boolean; datasets?: boolean; commons?: boolean; at?: string };

const sections = [
  ["publication", `${browsePath}?kind=publication`, "Publications"],
  ["project", `${browsePath}?kind=project`, "Software"],
  ["study", `${browsePath}?kind=study`, "Studies"],
  ["data", datasetsPath, "Datasets"],
  ["commons", dataCommonsPath, "Commons"],
  ["about", methodPath, "About"],
] as const;

/** The section a page belongs to: a kind's listing or one of its records, the datasets, or about. */
function section(view: DirectoryView, at?: string) {
  if (view.kind === "methodology") return "about";
  if (view.kind === "project") return "project";
  const url = new URL(at ?? (view.kind === "research" ? view.path : "/"), "https://directory.invalid");
  const path = url.pathname.replace(/\/$/, "");
  if (path === browsePath) {
    const kinds = url.searchParams.getAll("kind");
    return kinds.length === 1 ? kinds[0] : "";
  }
  if (path === dataCommonsPath) return "commons";
  if (path === datasetsPath || /^\/discover\/(dataset|regional-data)\//.test(path)) return "data";
  const record = /^\/discover\/(publication|work|study)\//.exec(path);
  return record ? (record[1] === "work" ? "project" : record[1]) : "";
}

function themeControl(id: string) {
  return `<div class="desk-theme" role="group" aria-label="Colour theme" id="${id}">
    <button type="button" data-theme-choice="light" aria-pressed="false">${icon("sun")}Day</button><button type="button" data-theme-choice="dark" aria-pressed="false">${icon("moon")}Night</button><button type="button" data-theme-choice="system" aria-pressed="false" title="Follow this device’s setting">${icon("auto")}Auto</button>
  </div>`;
}

function header(view: DirectoryView, nav: DirectoryNav) {
  const here = section(view, nav.at);
  const at = nav.at ?? "";
  const shown = { publication: nav.publications, project: true, study: nav.studies, data: nav.datasets, commons: nav.commons, about: true };
  const visible = sections.filter(([key]) => shown[key]);
  const link = ([key, path, label]: typeof sections[number], text: string = label) => {
    // The section's own page is the current page; a record or a filtered view sits within the section.
    const state = key !== here ? "" : at === path || view.kind === "methodology" ? ' aria-current="page"' : ' aria-current="true"';
    return `<a href="${path}"${state}>${text}</a>`;
  };
  const research = visible.filter(([key]) => key !== "commons" && key !== "about");
  const commons = visible.find(([key]) => key === "commons");
  const about = visible.find(([key]) => key === "about")!;
  return `<a class="skip-link" href="#main">Skip to content</a>
    <header class="directory-chrome desk-masthead">
      <div class="desk-frame desk-masthead-inner">
        <a class="desk-brand" href="/"${view.kind === "home" ? ' aria-current="page"' : ""}>
          <img class="desk-mark" src="/mark-a-fold.svg" alt="" width="32" height="32">
          <span class="desk-wordmark">The Valley Desk</span>
        </a>
        <nav class="desk-primary${visible.length > 5 ? " is-full" : ""}" aria-label="Primary">${visible.map(item => link(item)).join("")}</nav>
        <nav class="desk-compact" aria-label="Primary">
          <details name="desk-navigation">
            <summary${research.some(([key]) => key === here) ? ' class="is-current"' : ""}>Research</summary>
            <div class="desk-options">${research.map(item => link(item)).join("")}<a href="${browsePath}">All research</a></div>
          </details>
          ${commons ? link(commons, "Data Commons") : ""}
          <details name="desk-navigation">
            <summary${here === "about" ? ' class="is-current"' : ""}>More</summary>
            <div class="desk-options">
              ${link(about)}<a href="/discover/new">What’s new</a><a href="/discover/connect">Connect an assistant</a>
              <a href="/discover/suggest">Suggest research</a><a href="/discover/suggest#feedback">Feedback</a><a href="${impactPath}">Impact</a>${supportOpen() ? `<a href="${supportPath}">Support</a>` : ""}
              ${themeControl("menu-theme")}
            </div>
          </details>
        </nav>
      </div>
    </header>`;
}

/** The full skyline and the supporters stand at the foot of the home page. Every other page keeps a
 *  thin strip of the same city above the links. */
function footer(view: DirectoryView, nav: DirectoryNav) {
  const home = view.kind === "home";
  return `<footer class="directory-chrome desk-footer${home ? "" : " is-strip"}">
    <div class="desk-footer-sky">
      ${home ? supportersBand() : ""}
      <div class="desk-footer-art" aria-hidden="true"></div>
    </div>
    <div class="desk-footer-river">
    <div class="desk-frame desk-footer-inner">
      <nav class="desk-footer-links" aria-label="Footer">
        <a href="/discover/new">What’s new</a><a href="${browsePath}">Search</a><a href="/discover/updates.xml">RSS</a>${nav.commons ? `<a href="${dataCommonsPath}">Data commons</a>` : ""}<a href="${methodPath}#data">API and feeds</a><a href="/discover/suggest">Suggest research</a><a href="/discover/suggest#feedback">Feedback</a><a href="${impactPath}">Impact</a>${supportOpen() ? `<a href="${supportPath}">Support</a>` : ""}
      </nav>
      ${themeControl("directory-theme")}
      <p class="desk-footer-copy"><a class="desk-footer-brand" href="/">The Valley Desk</a> · Built by <a href="https://colelyons.com/">Cole Lyons</a></p>
    </div>
    </div>
  </footer>`;
}

function projectDetail(catalog: DirectoryCatalog, { project, related, now, linked, mentions, research }: Extract<DirectoryView, { kind: "project" }>) {
  const activity = lastActivity(project);
  const place = projectPlace(catalog, project);
  const papers = projectPapers(project);
  const countyBasis = project.countyBasis === "institution" ? " (institution location)"
    : project.countyBasis === "profile" ? " (GitHub profile location)" : "";
  const county = project.county && `<span class="meta-item">${icon("place")}${entityLink(catalog, "county", project.county, `${project.county} County`)}${countyBasis ? `<span class="muted">${countyBasis}</span>` : ""}</span>`;
  const account = githubAccount(project);
  const repeated = repeatedName(project.id);
  const tags = project.topics?.map(tag => `<a href="${facetHref("tag", tag)}">${html(tag)}</a>`).join(" · ");
  const pushed = timestamp(project.pushed);
  const updated = timestamp(project.updated);
  const created = timestamp(project.created);
  const facts = [
    ["License", [project.license && `<a href="${facetHref("license", project.license)}">${html(project.license)}</a>`, project.license_note && html(project.license_note)].filter(Boolean).join(" · ")],
    ["Repository metadata updated", updated],
    ["GitHub stars at capture", project.stars != null ? count(project.stars) : ""],
    ["GitHub topics", tags],
  ].filter(([, value]) => value);
  const repositoryState = project.archived === true ? "Archived on GitHub"
    : activity && activity < activityCutoff(now, 2) ? `Last recorded activity in ${activity.slice(0, 4)}` : "";
  return `<article class="frame page record-page project-page">
    <nav class="breadcrumb" aria-label="Breadcrumb">
      <a href="${browsePath}">Directory</a><span aria-hidden="true">/</span>${entityLink(catalog, "topic", project.topic)}
      ${recordBack(browsePath + "?kind=project")}
    </nav>
    <header class="record-head">
      <p class="record-kind">${kindIcon("software", "Software")}${project.language ? `<a href="${facetHref("language", project.language)}">${html(project.language)}</a>` : ""}${created ? `<span>Created on GitHub ${created}</span>` : ""}${pushed ? `<span>Code pushed ${pushed}</span>` : ""}</p>
      <h1>${html(project.name)}</h1>
      ${repeated ? `<p class="record-place">${html(repeated.owner)}${repeated.line ? " · " + repeated.line : ""}</p>` : ""}
      <p class="lede">${html(project.purpose)}</p>
      ${place || county ? `<p class="record-place">${place}${county || ""}</p>` : ""}
      ${repositoryState ? `<p class="archive-mark detail-archive">${html(repositoryState)}</p>` : ""}
      <p class="record-actions">${externalLink(project.code, "View code on GitHub ↗", "button primary")} ${externalLink(project.homepage, "Project website ↗", "button secondary")}</p>
    </header>
    <div class="record-body">
      <div>
        <section class="record-section" aria-labelledby="connection-title">
          ${recordSectionHeading()}
          <p class="record-evidence">${regionalLabel(project)} <span class="muted">${labelDefinitions[project.label]}</span></p>
          ${project.connection ? `<p>${html(project.connection)}</p>` : ""}
          <p class="detail-links">${externalLink(project.source, "View regional source ↗")}<a href="${methodPath}#regional-evidence">How regional evidence is labelled</a></p>
          ${recordDetails(project.checked ?? "", [
            ["Archive status", project.archived === false ? "Not archived" : ""],
          ])}
        </section>
        ${linked?.length ? `<section class="record-section"><h2>Publications in the directory</h2><ul class="plain-list">${linked.map(p => `<li><a href="${html(p.url)}">${html(p.title)}</a></li>`).join("")}</ul></section>` : ""}
        ${mentions?.length ? `<section class="record-section" aria-labelledby="mentions-title"><h2 id="mentions-title">Papers that link to this repository</h2><p class="muted">The full text of each paper links to this repository. A link can be a citation or use, not only a release.</p><ul class="plain-list">${mentions.map(p => `<li><a href="${html(p.url)}">${html(p.title)}</a></li>`).join("")}</ul></section>` : ""}
        ${papers.length ? `<section class="record-section" aria-labelledby="paper-title">
          <h2 id="paper-title">${papers.length === 1 ? "Paper" : "Papers"}</h2>
          <ul class="papers">${papers.map(paper => {
            const url = paperUrl(paper);
            const doi = paper.doi || (url?.startsWith("https://doi.org/") ? url.slice("https://doi.org/".length) : "");
            const title = paper.title || (doi ? `DOI ${doi}` : "Read the linked paper");
            const citation = [paper.venue, paper.year, paper.title && doi ? `DOI ${doi}` : ""].filter(Boolean);
            return `<li><cite>${externalLink(url, title) || html(title)}</cite>
              ${citation.length ? `<p>${html(citation.join(" · "))}</p>` : ""}</li>`;
          }).join("")}</ul>
        </section>` : ""}
      </div>
      ${facts.length ? `<section class="record-section repo-facts" aria-labelledby="metadata-title">
        <h2 id="metadata-title">Repository facts</h2>
        <dl class="facts">${facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>
      </section>` : ""}
    </div>
    ${renderUseGuidance(softwareUseGuidance(project))}
    ${similarSection(research ?? [], catalog, "Related publications and clinical studies in the region")}
    ${related.sameLab.length ? `<section class="related">
      <div class="section-heading"><h2>More from this lab or account</h2>${account ? entityLink(catalog, "lab", account, "All projects from this account") : ""}</div>
      ${projectCards(catalog, related.sameLab)}
    </section>` : ""}
    ${related.sameTopic.length ? `<section class="related">
      <div class="section-heading"><h2>Related work at the same institution</h2></div>
      ${projectCards(catalog, related.sameTopic)}
    </section>` : ""}
    ${feedbackBlock(projectPath(project), contactLink("Request removal by email", project), project.name)}
  </article>`;
}

function methodology(publications = false, studies = false, datasets = false, regionalData = false) {
  const places = (state: "PA" | "NJ") => counties.filter(county => county.state === state)
    .map(county => `<a href="/discover/county/${county.name.toLowerCase()}">${county.name}</a>`).join(", ");
  return `<article class="frame page prose-page">
    <nav class="breadcrumb" aria-label="Breadcrumb"><a href="${browsePath}">Directory</a></nav>
    <h1>About The Valley Desk</h1>
    <p class="lede">I started The Valley Desk because good healthcare research in this region was hard to find in one place: the papers, the code, the datasets, the trials.</p>
    <p class="desk-signature"><a href="https://colelyons.com/">Cole Lyons</a>, founder</p>
    <nav class="desk-jumps" aria-label="About this directory">
      <a href="#coverage">Coverage</a><a href="#regional-evidence">Verification</a><a href="#corrections">Corrections</a><a href="#citing">Cite</a><a href="#data">API</a>
    </nav>
    <section>
      <h2>Methodology</h2>
      <p>Every date shown comes from the source: when a paper was published, when a repository was created on GitHub and when its code was last pushed, when a study was first posted and last updated on ClinicalTrials.gov, when a dataset was released, and when a publisher last updated a regional dataset. Listings can be sorted by the latest of these dates or by the original one.</p>
    </section>
    <section>
      <h2>What gets listed</h2>
      ${publications ? `<p>A publication needs a persistent DOI, PubMed ID or preprint identifier, a health or life-science subject, and a regional institution named in the affiliation metadata. Corrections and retraction notices are excluded. An eligible paper that has been retracted carries a retraction label. Linked preprint and journal versions have separate records and count once in publication totals.</p>` : ""}
      <p>A repository must contain its own work and have a plausible health, biomedical or life sciences purpose described in the repository or a linked source. A roster, an institution’s page or a releasing paper with a regional affiliation must connect the project to the region.</p>
      <p>Empty repositories, coursework, personal configuration, unmodified forks and general-purpose mirrors are excluded.</p>
      ${publications ? `<p>Projects and publications use eight health topics. A publication that the topic rules cannot place in a health topic carries the label Other science. It remains searchable and appears on institution and county pages, but it has no topic page or topic feed.</p>` : ""}
      ${studies ? `<p>The clinical studies index includes interventional trials, observational studies and expanded access records from ClinicalTrials.gov. A study needs at least one registry-listed facility in a supported county. We use the reported city and state, a corroborated institution site or a Census ZIP Code Tabulation Area contained in one county. Ambiguous locations are held until their county can be supported. Overall and site statuses come from the registry. Study listings can be searched by registry condition.</p>` : ""}
      ${regionalData ? `<p id="regional-data">Regional data records describe public data about the Delaware Valley, sourced from the publisher’s public record. Coverage and access reflect what that source states. The directory does not infer missing details.</p>` : ""}
      ${datasets ? `<p id="datasets">A dataset is a public repository record, such as a GEO series, a BioProject, a dbGaP or EGA study, a PRIDE project, a set of Protein Data Bank structures or a DOI for deposited data. The repository record or a paper can establish a regional connection. Some earlier listings rely on a related paper. Check whether the paper produced the data before crediting its authors. Access is <strong>Open</strong> when anyone can download the files, <strong>Registration</strong> when a free account or terms of use are required, and <strong>Controlled</strong> when a data access committee reviews each request. The release date is the repository’s date. Cite the repository ID and any paper identified as producing the data. Other paper links describe related research.</p>` : ""}
    </section>
    ${publications ? `<section id="related-research">
      <h2>Finding related research and collaborators</h2>
      <p>The directory points to groups, never to individual people. Bylines show author names as the source records them, and there are no pages or searches that gather one person’s work.</p>
      <p><strong>Similar research</strong> on a publication, clinical study or software page lists other regional listings that share the record’s distinctive subject words: its subject terms or conditions and the less common words of its title. Common words and indexing tags such as “Humans” or “Adult” are ignored. Similarity is a text match, not a judgment about quality or a claim that the work is connected.</p>
      <p><strong>Who works on this in the region</strong> appears beside a search. It counts the institutions and counties named on the 400 listings that best match the search, or on all matches when there are fewer.</p>
      <p><strong>Shares the most research with</strong> on an institution page counts the publications and clinical studies that also name another regional institution outside the first institution’s own schools, units and hospitals. A school counts with its university. A health system and its university are separate institutions: Penn Medicine and the University of Pennsylvania, Jefferson Health and Thomas Jefferson University, Temple Health and Temple University each list the other as a partner. These counts are refreshed with each data load.</p>
      <p>Searches are ordered by relevance by default, using the full-text ranking of titles and subject terms.</p>
    </section>` : ""}
    ${publications ? `<section id="counting">
      <h2>How papers are counted</h2>
      <ul>
        <li><strong>One article, one count.</strong> A preprint and its journal version count once. So does an article printed in several journals, such as a society guideline: printings share a work when the title, a shared author and the year agree. Letters answering an article stay separate.</li>
        <li><strong>Paper types.</strong> Articles, reviews, trial reports, editorials, case reports, letters and conference abstracts all count as papers. The publications list has a paper type filter.</li>
        <li><strong>Institutions.</strong> A medical school counts with its university. A health system and its hospitals count apart from the university, so a paper that names both counts once for each.</li>
        <li><strong>Sites in the region.</strong> A paper enters the directory only through an author address in the nine counties. For institutions that also have sites elsewhere, such as Rutgers, Merck and Johnson &amp; Johnson, a count is papers from its sites in the region, not all of its work.</li>
        <li><strong>Recent months.</strong> Papers reach the directory weeks after they are published, so the current month and the month before it are still filling in.</li>
        <li><strong>Free full text.</strong> The figure has three kinds: open licence, accepted manuscript and free to read only. A work counts once, in the most open kind it has.</li>
        <li><strong>Subject headings.</strong> Heading counts changed abruptly in spring 2024 in the source data. The share of papers carrying Female rose from 17% in late 2023 to 39% by mid-2024, Male from 13% to 36%, and Stroke fell from about 1.0% to 0.6%. No source gives an exact date, and the share of recent papers falls again because newer papers are not yet indexed. A rise or fall in a heading across 2024 can come from the labelling and not from the research.</li>
      </ul>
    </section>
    <section id="topics">
      <h2>How topics are assigned</h2>
      <p>Each paper has one of nine topics. A language model (${html(topicModel)}) assigns it from the title, the journal and up to eight subject headings or keywords; for a generic supplement title it also reads a short abstract excerpt. A subject heading such as Medical Imaging or Public Health decides when the title says the same thing. A paper with no headings is labelled from its title and journal alone. A person has checked no sample of these labels, so no agreement rate is published.</p>
      <dl class="definition-list">${topicDefinitions.map(([name, covers]) => `<div><dt>${html(name)}</dt><dd>${html(covers[0].toUpperCase() + covers.slice(1))}.</dd></div>`).join("")}</dl>
    </section>` : ""}
    <section id="regional-evidence">
      <h2>Regional evidence</h2><p>For scholarly work, a Verified affiliation names the institution and a regional place, or a single-site regional institution. Listed indicates an indexer assignment or an institution match with an uncertain site. Company affiliations require a stated regional site. A county requires evidence placing the affiliation there. On multi-institution papers, filters match the institutions and counties recorded for the work. Follow the affiliation source to identify the site. A byline reports names as published.</p>
      <dl class="definition-list">
        <div id="verified"><dt>${regionalLabel({ label: "Verified" })}</dt><dd>${labelDefinitions.Verified}</dd></div>
        <div id="listed"><dt>${regionalLabel({ label: "Listed" })}</dt><dd>${labelDefinitions.Listed}</dd></div>
      </dl>
      <p>Listing cards show the label as an icon, followed by the institution, account or place it names. Hover over the icon or open the listing for the full connection.</p>
      <ul class="evidence-key" aria-label="Icon key">
        <li><span class="evidence-mark is-verified">${icon("verified")}</span>Verified</li>
        <li><span class="evidence-mark">${icon("listed")}</span>Listed</li>
        <li>${icon("institution")} Institution</li><li>${icon("account")} Lab or GitHub account</li>
        <li>${icon("place")} Place or county</li><li>${icon("source")} Source record</li>
      </ul>
      <p>A label describes the evidence for the regional connection. Follow the project’s regional source for the specific claim. Placement in the directory does not establish ownership, employment, a worksite or clinical validation.</p>
    </section>
    <p><a href="${impactPath}">Impact &amp; Sustainability</a> shows what the directory covers and how the work is funded.</p>
    <section id="coverage">
      <h2>Regional and repository coverage</h2>
      <p><strong>Pennsylvania</strong> ${places("PA")}.</p>
      <p><strong>New Jersey</strong> ${places("NJ")}.</p>
      <p>County counts include listings with a source-supported county. Activity uses the last code push when captured, or the GitHub repository update date otherwise. Repository update dates can reflect changes besides code. Missing language, license, paper and county fields are omitted from project summaries.</p>
    </section>
    <section id="corrections">
      <h2>Corrections, removals and submissions</h2>
      <p><a href="/discover/suggest">Suggest research</a>. Every listing page also has a short correction form. For a removal request, ${contactLink("email the directory team")} with the listing URL or directory ID and the reason for the request.</p>
    </section>
    <section id="citing">
      <h2>Citing a listing</h2>
      <p>Cite the publication or repository itself, using the publisher link or DOI on its page. To cite the regional connection, give the directory page URL, its evidence label and the date you accessed it. Counts on institution, topic and county pages are computed when the page is requested and change as listings are added or removed.</p>
    </section>
    <section id="data">
      <h2>Machine-readable directory</h2><p><a href="/discover/updates.xml">Subscribe to directory additions</a>. Institution, topic and county pages offer scoped feeds.</p>
      <p><a href="${apiPath}">Download the project catalog as JSON</a>. It returns a <code>projects</code> array. Use <code>${apiPath}/{id}</code> for a single <code>project</code> by GitHub repository ID.</p>
      ${publications ? `<p><a href="/api/directory/publications">Browse publication records as JSON</a>. Results include distinct work and record totals, with up to 24 records per page.</p>` : ""}
      ${studies ? `<p><a href="/api/directory/studies">Browse clinical studies as JSON</a>. Look up one study with <code>/api/directory/studies/{NCTId}</code>.</p>` : ""}
      ${datasets ? `<p><a href="/api/directory/datasets">Browse datasets as JSON</a>. Look up one dataset with <code>/api/directory/datasets/{percent-encoded ID}</code>. The access, datatype and repository filters also work on the datasets page.</p>` : ""}
      <p><a href="/api/directory/listings">Read directory additions as JSON</a>. Use the institution, topic, county and kind filters to narrow a feed or JSON listing.</p>
      <p>The endpoints support GET and HEAD. Removed projects are excluded from the catalog and return HTTP 410 at their own URL. The endpoints return HTTP 503 when removal records are unavailable.</p>
      <p>Search engines and AI assistants may crawl and cite the public pages. <a href="/robots.txt">robots.txt</a> states the crawler policy, <a href="/llms.txt">llms.txt</a> summarizes the site for language-model tools, and the <a href="/sitemap.xml">sitemap</a> lists every public page.</p>
      <p><a href="/discover/connect">Connect an AI assistant</a> to search the directory through its read-only MCP server at <code>/mcp</code>.</p>
    </section>
  </article>`;
}

const messages = {
  "listing-removed": ["Publication removed","This publication has been removed from the directory."],
  "study-removed": ["Clinical study removed", "This study has been removed from the directory."],
  "dataset-removed": ["Dataset removed", "This dataset has been removed from the directory."],
  "regional-data-removed": ["Regional data removed", "This regional data record has been removed from the directory."],
  "removed": ["Project removed", "This project is no longer listed in the directory."],
  "not-found": ["Page not found", "The link may be old or mistyped. You can still search the directory."],
  "unavailable": ["Directory temporarily unavailable", "Please try again in a few minutes."],
} as const;

function pageMessage(view: Extract<DirectoryView, { kind: "retired" | keyof typeof messages }>): readonly [string, string] {
  if (view.kind === "unavailable" && view.importing) {
    return [messages.unavailable[0], "The directory is busy. Please wait about a minute before trying again."];
  }
  return view.kind === "retired"
    ? [`${view.section} is retired`, "Find regional healthcare research or follow new listings in the directory."]
    : messages[view.kind];
}

type Schema = Record<string, unknown>;
type Head = {
  title: string; description: string; canonical?: string; robots?: string; schema: Schema[];
  meta?: string; feed?: { title: string; href: string }; ogType?: string;
};

export function breadcrumbSchema(origin: string, crumbs: [string, string][]): Schema {
  return {
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: origin + path })),
  };
}

/** The directory as a catalogue of two datasets, described from the public endpoints. */
export function dataCatalogSchema(origin: string, publications: boolean): Schema {
  const dataset = (name: string, description: string, api: string) => ({
    "@type": "Dataset", name, description, url: origin + browsePath, isAccessibleForFree: true,
    spatialCoverage: { "@type": "Place", name: "Delaware Valley: Bucks, Chester, Delaware, Montgomery and Philadelphia counties, Pennsylvania; Burlington, Camden, Gloucester and Mercer counties, New Jersey" },
    distribution: { "@type": "DataDownload", encodingFormat: "application/json", contentUrl: origin + api },
  });
  return {
    "@type": "DataCatalog", "@id": origin + "/#catalog", name: "The Valley Desk research directory", url: origin + browsePath,
    description: "Healthcare research connected to the nine-county Delaware Valley, with the source of each regional connection.",
    publisher: { "@type": "Organization", name: siteName, url: origin + "/" },
    dataset: [
      ...(publications ? [dataset("Regional healthcare publications", "Scholarly publications with an author affiliation at a Delaware Valley institution, with the affiliation source and evidence label.", "/api/directory/publications")] : []),
      dataset("Regional research software", "Public GitHub repositories with a health or life-science purpose and a documented connection to a Delaware Valley institution.", apiPath),
    ],
  };
}

function websiteSchema(origin: string): Schema {
  return {
    "@type": "WebSite", "@id": origin + "/#website", name: siteName, url: origin + "/", description, inLanguage: "en-US",
    potentialAction: {
      "@type": "SearchAction",
      target: { "@type": "EntryPoint", urlTemplate: `${origin}/discover/search?q={search_term_string}` },
      "query-input": "required name=search_term_string",
    },
  };
}

function hasQuery(view: Extract<DirectoryView, { kind: "results" }>) {
  const { q, paper, since, facets, page, sort } = view.data.query;
  return !!(q || paper || since || Object.keys(facets).length || page > 1 || (sort !== "updated" && sort !== "relevance"));
}

function pageHead(view: DirectoryView, origin: string, catalog: DirectoryCatalog, commons: boolean): Head {
  const url = (path: string) => origin + path;
  const basic = (title: string, summary: string, path?: string): Head => ({ title, description: summary, canonical: path, schema: [] });
  switch (view.kind) {
    case "research": {
      const schemas = view.schema ? (Array.isArray(view.schema) ? view.schema : [view.schema]) : [];
      return {
        ...basic(view.title, view.summary, view.canonical ?? view.path), robots: view.robots, meta: view.meta, feed: view.feed, ogType: view.ogType,
        schema: [...schemas, ...(view.breadcrumbs ? [breadcrumbSchema(origin, view.breadcrumbs)] : [])],
      };
    }
    case "home": {
      const lede = view.summary ? homeDescription(view.summary) : description;
      return { ...basic(commons ? "Delaware Valley health data and research" : "Healthcare research in the Delaware Valley",
        commons ? "Explore regional health measures, service sites, hospital finances and the healthcare research directory across nine Delaware Valley counties." : lede, "/"),
        schema: [websiteSchema(origin), dataCatalogSchema(origin, !!view.publications)] };
    }
    case "results": {
      const head = resultsHead(view.data);
      const scope = view.data.scope?.entity;
      return { ...head, robots: view.noindex || hasQuery(view) ? "noindex, follow" : undefined,
        feed: scope && (scope.kind === "institution" || scope.kind === "topic")
          ? { title: `Additions: ${head.title}`, href: `/discover/updates.xml?${scope.kind}=${scope.slug}` } : undefined,
        schema: [
          { "@type": "CollectionPage", url: url(head.canonical), name: head.title, description: head.description, isPartOf: { "@id": origin + "/#website" } },
          breadcrumbSchema(origin, [["Directory", browsePath], ...(scope ? [[head.title.split(" · ")[0], head.canonical] as [string, string]] : [])]),
        ] };
    }
    case "project": {
      const { project } = view;
      const path = projectPath(project);
      const repo = httpsUrl(project.code);
      const homepage = httpsUrl(project.homepage);
      const license = httpsUrl(project.license);
      const citations = projectPapers(project).flatMap(paper => paperUrl(paper) ?? []);
      const where = [project.institution, project.county && `${project.county} County`].filter(Boolean).join(", ");
      return { ...basic(project.name, `${project.purpose}${/[.!?]$/.test(project.purpose) ? "" : "."} Research software${where ? ` connected to ${where}` : ""} in The Valley Desk directory, with the source of its regional connection.`, path), ogType: "article", schema: [{
        "@type": "SoftwareSourceCode", name: project.name, description: project.purpose, url: url(path),
        ...(repo ? { codeRepository: repo } : {}), ...(homepage ? { sameAs: homepage } : {}),
        programmingLanguage: project.language || undefined, license,
        dateModified: project.updated || project.pushed || undefined, dateCreated: project.created || undefined,
        keywords: project.topics?.length ? project.topics.join(", ") : undefined, about: project.topic,
        ...(project.institution ? { sourceOrganization: { "@type": "Organization", name: project.institution } } : {}),
        citation: citations.length ? citations : undefined,
      }, breadcrumbSchema(origin, [["Directory", browsePath], [project.topic, catalog.entityHref("topic", project.topic)], [project.name, path]])] };
    }
    case "methodology": {
      const head = basic("About The Valley Desk", "How The Valley Desk selects healthcare research listings, what Verified and Listed regional evidence means, which dates it records, and how to request a correction or removal.", methodPath);
      return { ...head, schema: [
        { "@type": "AboutPage", name: head.title, url: url(methodPath), description: head.description, isPartOf: { "@id": origin + "/#website" } },
        dataCatalogSchema(origin, !!view.publications),
        breadcrumbSchema(origin, [["Directory", browsePath], ["About The Valley Desk", methodPath]]),
      ] };
    }
    default: return basic(...pageMessage(view));
  }
}

function homeDescription(summary: DirectorySummary) {
  const pubs = summary.kinds.publication?.works ?? 0, projects = summary.kinds.project?.works ?? 0;
  const studies = summary.kinds.study?.works ?? 0;
  const datasets = summary.kinds.dataset?.works ?? 0;
  const parts = [`${count(pubs)} publications`, `${count(projects)} research software projects`,
    ...(studies ? [`${count(studies)} clinical studies`] : []), ...(datasets ? [`${count(datasets)} datasets`] : [])];
  const holdings = parts.slice(0, -1).join(", ") + " and " + parts.at(-1);
  return `${holdings} connected to the nine-county Delaware Valley in Pennsylvania and New Jersey. Search by institution, topic or county and follow new listings.`;
}

function jsonLd(schemas: Schema[], nonce?: string) {
  if (!schemas.length) return "";
  const value = schemas.length === 1 ? { "@context": "https://schema.org", ...schemas[0] } : { "@context": "https://schema.org", "@graph": schemas };
  const safe = JSON.stringify(value).replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e").replaceAll("&", "\\u0026");
  return `<script id="directory-schema" type="application/ld+json"${nonce ? ` nonce="${html(nonce)}"` : ""}>${safe}</script>`;
}

/** The JSON twin of a directory page, so agents can skip the HTML. */
export function jsonAlternate(path: string | undefined, collections: DatasetCollections = "both") {
  if (!path) return undefined;
  const [base, raw = ""] = path.split("?");
  const record: [RegExp, string][] = [
    [/^\/discover\/publication\/(.+)$/, "/api/directory/publications/"],
    [/^\/discover\/study\/(.+)$/, "/api/directory/studies/"],
    [/^\/discover\/dataset\/(.+)$/, "/api/directory/datasets/"],
    [/^\/discover\/regional-data\/(.+)$/, "/api/directory/regional-data/"],
    [/^\/discover\/work\/(\d+)$/, "/api/directory/projects/"],
  ];
  for (const [pattern, api] of record) {
    const match = pattern.exec(base);
    if (match) return api + match[1];
  }
  const params = new URLSearchParams(raw);
  const scope = /^\/discover\/(institution|topic|county)\/([^/]+)$/.exec(base);
  // The API keeps its date-added default for existing clients. Link the
  // source-date order shown on these pages and preserve relevance for searches.
  if ((scope || base === browsePath || base === datasetsPath) && !params.has("tools")) {
    if (params.get("sort") === "added") params.delete("sort");
    if (!params.get("sort") && !params.get("q")) params.set("sort", "activity");
  }
  if (base === "/discover/new") {
    // Updated records compares each source's original and latest dates. There
    // is no equivalent API filter.
    if (params.get("mode") === "updated") return undefined;
    params.set("sort", "activity");
  }
  for (const field of ["tools", "sent", "after", "before", "mode", "partner", "view"]) params.delete(field);
  if (base === "/discover/datasets") {
    const selected = params.get("kind");
    const kind = selected === "dataset" || selected === "regional-data" ? selected : collections;
    // There is no JSON route for the combined catalog. A disabled collection
    // has no endpoint either, even when an old link names it explicitly.
    if (kind === "both" || (collections !== "both" && collections !== kind)) return undefined;
    const api = kind === "regional-data" ? "/api/directory/regional-data" : "/api/directory/datasets";
    params.delete("kind");
    return api + (params.size ? "?" + params : "");
  }
  const query = params.toString();
  if (scope) return `/api/directory/listings?${scope[1]}=${scope[2]}${query ? "&" + query : ""}`;
  if (base === "/discover/works" || base === "/discover/new" || base === "/") return "/api/directory/listings" + (query ? "?" + query : "");
  return undefined;
}

/** Scope enhancements to the server-rendered page. Commons chooses its own sheets
 * from the requested view and supplies them through the same versioned loader. */
function pageAssets(view: DirectoryView) {
  const stylesheets = new Set(view.kind === "research" ? view.stylesheets : undefined);
  const scripts = new Set(["desk-actions.js", ...(view.kind === "research" ? view.scripts ?? [] : [])]);
  stylesheets.add("desk-home.css");
  if (view.kind === "home") stylesheets.add("desk-impact.css");
  if (view.kind === "results") stylesheets.add("desk-directory.css");
  if (view.kind === "project") stylesheets.add("desk-records.css");
  if (view.kind === "research") {
    const path = view.path.split("?")[0].replace(/\/$/, "");
    const profile = /^\/discover\/(?:county|institution|topic)\//.test(path);
    if (profile || [browsePath, datasetsPath, "/discover/new"].includes(path)) stylesheets.add("desk-directory.css");
    if (profile || path === "/discover/new" || path === "/discover/connections") stylesheets.add("desk-profiles.css");
    if (path === "/discover/connections") scripts.add("desk-profiles.js");
    for (const name of ["papers", "studies", "journals"]) {
      if (view.content.includes(`data-drawing="${name}"`)) {
        scripts.add(`drawing-${name}.js`);
        stylesheets.add(`drawing-${name}.css`);
      }
    }
    if (/^\/discover\/(?:publication|study|work|dataset|regional-data)\//.test(path)) stylesheets.add("desk-records.css");
  }
  return { stylesheets: [...stylesheets], scripts: [...scripts] };
}

export function renderDirectoryPage(view: DirectoryView, catalog: DirectoryCatalog, origin: string, nonce?: string, nav: DirectoryNav = {}, assetVersion?: string) {
  let content: string;
  switch (view.kind) {
    case "research": content = view.content; break;
    case "home": content = renderDirectoryHome(catalog, view, nav.commons); break;
    case "results": content = renderDirectoryResults(catalog, view.data); break;
    case "project": content = projectDetail(catalog, view); break;
    case "methodology": content = methodology(view.publications, view.studies, view.datasets, view.regionalData); break;
    default: {
      const [title, message] = pageMessage(view);
      content = `<section class="frame page message-page"><h1>${html(title)}</h1><p>${html(message)}</p>
        ${view.kind === "unavailable"
          ? '<a class="button primary" href="">Try this page again</a>'
          : `<a class="button primary" href="${browsePath}">Browse research</a>`}</section>`;
    }
  }
  const head = pageHead(view, origin, catalog, !!nav.commons);
  const alternate = jsonAlternate(head.canonical, view.kind === "research" ? view.datasetCollections : undefined);
  const title = `${head.title} · ${siteName}`;
  const canonical = head.canonical ? origin + head.canonical : undefined;
  const robots = canonical ? head.robots : "noindex";
  const feed = head.feed ?? { title: "Directory additions", href: "/discover/updates.xml" };
  const asset = (name: string) => directoryAssetPath(name, assetVersion);
  const { stylesheets, scripts } = pageAssets(view);
  return `<!doctype html>
<html lang="en-US">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${html(title)}</title>
    <meta name="description" content="${html(head.description)}">
    ${robots ? `<meta name="robots" content="${robots}">` : ""}
    ${canonical ? `<link rel="canonical" href="${html(canonical)}">
    <meta property="og:type" content="${head.ogType ?? "website"}">
    <meta property="og:site_name" content="${siteName}">
    <meta property="og:title" content="${html(title)}">
    <meta property="og:description" content="${html(head.description)}">
    <meta property="og:url" content="${html(canonical)}">
    <meta property="og:locale" content="en_US">
    <meta property="og:image" content="${html(origin)}/directory-share.png">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:image:alt" content="The Valley Desk, healthcare research in the Delaware Valley">
    <meta name="twitter:card" content="summary_large_image">
    <link rel="alternate" type="application/rss+xml" title="${html(feed.title)}" href="${html(feed.href)}">` : ""}
    ${alternate ? `<link rel="alternate" type="application/json" href="${html(alternate)}">` : ""}
    ${head.meta ?? ""}
    ${jsonLd(head.schema, nonce)}
    <link rel="stylesheet" href="${asset("directory-chrome.css")}">
    <link rel="stylesheet" href="${asset("directory.css")}">
    ${stylesheets.map((sheet) => `<link rel="stylesheet" href="${html(asset(sheet))}">`).join("")}
    <script src="${asset("theme.js")}"></script>
    <script src="${asset("directory-theme.js")}" defer></script>
    <script src="${asset("webmcp.js")}" defer></script>
    ${view.kind === "project" || view.kind === "research" ? `<script src="${asset("directory-feedback.js")}" defer></script>` : ""}
    <script src="${asset("directory-search.js")}" defer></script>
    ${scripts.map((script) => `<script src="${html(asset(script))}" defer></script>`).join("")}
    ${view.kind === "research" && view.path === "/discover/data" ? `<script src="${asset("directory-charts.js")}" defer></script>` : ""}
    <link rel="icon" href="/favicon.svg" type="image/svg+xml">
    <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  </head>
  <body class="directory-site"${measurementAttributes()}>
    ${header(view, nav)}
    ${content.includes('class="county-glyph"') || view.kind === "research" || view.kind === "home" ? countyGlyphShapes : ""}
    <main id="main" tabindex="-1">${content}</main>
    ${footer(view, nav)}
    <p class="directory-pending" role="status" aria-atomic="true"></p>
  </body>
</html>`;
}
