import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createDirectoryCatalog } from "../src/ingest/public-directory-data";
import { renderDirectoryPage } from "../src/ingest/public-directory-page";
import {
  regionalDataLinks, renderDataset, renderPublication, type Dataset, type Publication,
} from "../src/ingest/public-directory-research";
import worker from "../worker.js";

const origin = "https://thevalleydesk.org";

test("publication copy preserves source precision, truncated author lists, retraction and title safety", () => {
  const p: Publication = {
    id: "doi:10.9999/fixture", title: 'Regional "study" & <em>atlas</em>.', type: "article", venue: "Fixture Journal",
    doi: "10.9999/fixture", published: "2026-03", added: "2026-04-11", checked: "2026-04-12",
    topic: "Public health", terms: [], authors: [{ name: "A. Author" }], author_count: 3,
    institutions: [], counties: [], label: "Verified", connection: "Test affiliation.",
    source: "https://example.org/source", url: "https://example.org/paper", open_access: null,
    projects: [], published_as: null, preprint_of: null, retracted: true,
  };
  const page = renderPublication(p, [], [], undefined, createDirectoryCatalog([]));
  assert.match(page, /data-results-back href="\/discover\/works\?kind=publication">Back to results/);
  assert.match(page, /Read the publication ↗<\/a> <button [^>]*data-copy-text="A. Author, et al. Regional &quot;study&quot; &amp; atlas \[retracted\]\. Fixture Journal\. Mar 2026\. https:\/\/doi.org\/10.9999\/fixture">Copy citation/);
  assert.match(page, /<dt>DOI<\/dt><dd><a href="https:\/\/doi.org\/10.9999\/fixture"/);
  assert.match(page, /Source checked <time datetime="2026-04-12"/);
  assert.match(page, /Regional connection<\/h2><a href="#correction">Report an issue/);
  assert.match(page, /<p id="correction-title">Regional &quot;study&quot; &amp; atlas<\/p>/);
  assert.match(page, /<textarea id="correction" aria-describedby="correction-title" name="message"/);
  assert.match(page, /optional, for a reply[\s\S]*Request removal by email/);
});

test("a paper page keeps headings, keywords, funders, notices and directory citations apart", () => {
  const authors = Array.from({ length: 40 }, (_, i) => ({ name: "Author " + i, ...(i === 35 ? { institutions: ["wistar"] } : {}) }));
  const p: Publication = {
    id: "doi:10.9999/full", title: "Full record", type: "article", venue: "Fixture Journal", doi: "10.9999/full", published: "2026-03",
    added: "2026-04-11", checked: "2026-04-12", topic: "Public health", terms: ["Humans", "Stroke"], major_terms: ["Stroke"],
    keywords: ["gait <b>speed</b>"], funders: ["National Cancer Institute"], citations: { count: 1, source: "Europe PMC", checked: "2026-12-23" },
    cites: Array.from({ length: 7 }, (_, i) => ({ id: "doi:10.9999/r" + i, title: "Reference " + i })),
    cited_here: { count: 213, papers: [{ id: "doi:10.9999/later", title: "Later paper" }] },
    notices: [{ type: "correction", url: "https://doi.org/10.9999/fix" }],
    authors, author_count: 40, institutions: ["wistar"], counties: [], label: "Listed", connection: "Test affiliation.",
    source: "https://example.org/source", url: "https://example.org/paper", open_access: null,
    projects: [], published_as: null, preprint_of: null, retracted: false,
  };
  const render = (change: Partial<Publication> = {}) => renderPublication({ ...p, ...change },
    [{ id: "wistar", name: "The Wistar Institute", aliases: [], sites: [] }], [], undefined, createDirectoryCatalog([]));
  const page = render();
  assert.match(page, /<dt>Subject headings<\/dt><dd><strong>Stroke<\/strong>; Humans <span class="muted">Main subjects in bold/);
  assert.match(page, /<dt>Author keywords<\/dt><dd>gait &lt;b&gt;speed&lt;\/b&gt;/);
  assert.match(page, /<dt>Funders<\/dt><dd>National Cancer Institute/);
  assert.match(page, /<dt>Cited by<\/dt><dd>1 work in Europe PMC, Dec 23, 2026/);
  assert.match(page, /href="https:\/\/doi\.org\/10\.9999\/fix"[^>]*>Correction/);
  assert.match(page, /and 30 more<\/summary>/);
  assert.match(page, /The Wistar Institute<\/dt><dd>Author 35/);
  assert.match(page, /References in the directory <span class="muted">7<\/span>[\s\S]*2 more<\/summary>/);
  assert.match(page, /Cited in the directory by <span class="muted">213<\/span>/);
  assert.match(render({ terms: [], major_terms: [], indexing: "awaiting" }), /Not assigned by PubMed yet/);
  // A record from before these fields shows none of them.
  const bare = render({ major_terms: undefined, keywords: undefined, funders: undefined, citations: undefined, cites: undefined, cited_here: undefined, notices: undefined });
  assert.doesNotMatch(bare, /Author keywords|Funders|Cited by|in the directory|undefined/);
});

test("a deposit keeps informative prose and replaces only repeated or clipped titles", () => {
  const d: Dataset = JSON.parse(readFileSync("test/fixtures/research-datasets/datasets.jsonl", "utf8").split("\n")[0]);
  const detail = (summary: string) => renderDataset({ ...d, summary }, [], []);
  assert.match(detail(d.summary), /<p class="lede">Bulk RNA profiles/);
  for (const echo of [d.title, "Research dataset: " + d.title + ".", "Research dataset: Fictional Estuary…"]) {
    assert.match(detail(echo), /<p class="lede">Counts matrix \(TSV\) · 24 samples · Open access<\/p>/);
  }
  assert.match(detail("Research dataset: A separate study."), /<p class="lede">Research dataset: A separate study\.<\/p>/);
  const controlled = renderDataset({ ...d, summary: d.title, format: null, size: null, released: null, access: "controlled", id: "doi:10.9999/fixture", repository: "Fictional archive" }, [], []);
  assert.match(controlled, /<p class="lede">Controlled access<\/p>/);
  assert.match(controlled, /Size and format unavailable/);
  assert.match(controlled, /No release date on record/);
  assert.match(controlled, /Check the repository’s reuse terms/);
});

test("a clone command has a keyboard scroll target and copies the exact safe command", () => {
  const project = {
    id: "123", code: "https://github.com/Example/Long-Repository-Name", name: "Example project", purpose: "Example.",
    topic: "Data", label: "Listed" as const, pushed: "2024-01-01", updated: "2025-01-01", checked: "2026-01-01",
  };
  const catalog = createDirectoryCatalog([project]);
  const page = renderDirectoryPage({
    kind: "project", project, related: catalog.related(project, new Set()), now: new Date("2026-01-02"),
  }, catalog, origin);
  assert.match(page, /Code pushed <time datetime="2024-01-01"/);
  assert.match(page, /Repository metadata updated<\/dt><dd><time datetime="2025-01-01"/);
  assert.match(page, /Source checked <time datetime="2026-01-01"/);
  assert.match(page, /<pre tabindex="0"[^>]*><code>(git clone https:\/\/github\.com\/Example\/Long-Repository-Name\.git)<\/code><\/pre><button [^>]*data-copy-text="\1">Copy command/);
});

test("regional detail links count only the corresponding live Commons collection after visibility checks", async (t) => {
  const directory = new DatabaseSync(":memory:");
  const commons = new DatabaseSync(":memory:");
  t.after(() => { directory.close(); commons.close(); });
  directory.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  for (const m of ["0046_research_directory", "0047_clinical_studies", "0048_paper_repository_links", "0050_datasets", "0052_regional_data"])
    directory.exec(readFileSync(`migrations/${m}.sql`, "utf8"));
  const measures = "regional:county-health-rankings-2025", sites = "regional:hrsa-health-center-sites";
  const record = {
    title: "Illustrative regional data", summary: "Publisher description.", publisher: "Fixture agency", portal: "Fixture portal",
    url: "https://example.org/data", topic: "public-health", counties: ["camden"], access: "open",
    how_to_use: { step: "Download data", url: "https://example.org/help", caveats: ["Fixture limit."], citation: "Agency citation" },
    added: "2026-01-01", checked: "2026-01-02",
  };
  for (const id of [measures, sites]) directory.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)").run(
    id, "regional-data", record.title, record.added, "", record.topic, id, record.summary, JSON.stringify({ ...record, id }), "{}");
  commons.exec("CREATE TABLE datasets(id TEXT,kind TEXT,row_count INTEGER); CREATE TABLE measures(dataset_id TEXT)");
  commons.prepare("INSERT INTO datasets VALUES(?,?,?),(?,?,?)").run(measures, "observations", 451, sites, "places", 1001);
  commons.prepare("INSERT INTO measures VALUES(?),(?),(?)").run(measures, measures, "regional:unrelated");
  let reads = 0;
  const binding = (db: DatabaseSync) => ({
    prepare(sql: string) {
      if (db === commons) reads++;
      const all = (...args: string[]) => ({ results: db.prepare(sql).all(...args) });
      return { all: () => all(), bind: (...args: string[]) => ({ all: () => all(...args) }) };
    },
  });
  const env = { DIRECTORY_PUBLIC_ENABLED: "true", PUBLICATIONS_PUBLIC_ENABLED: "true", VALLEY_DESK_DB: binding(directory) };
  const get = (id: string, enabled = true, api = false) => worker.fetch(
    new Request(origin + (api ? "/api/directory/regional-data/" : "/discover/regional-data/") + encodeURIComponent(id)),
    { ...env, VALLEY_DATA_DB: enabled ? binding(commons) : undefined }, {});
  assert.equal((await get(measures)).status, 404);
  directory.exec("UPDATE regional_data_visibility SET enabled=1");
  assert.equal((await get(measures, true, true)).status, 200);
  assert.doesNotMatch(await (await get(measures, false)).text(), /href="\/discover\/data\?/);
  assert.equal(reads, 0);
  const html = await (await get(measures)).text();
  assert.match(html, /href="\/discover\/data\?dataset=regional%3Acounty-health-rankings-2025" class="button primary">Explore 2 measures<\/a> <a [^>]*>View public record/);
  assert.match(html, /Open the starter query or download[\s\S]*Fixture limit\.[\s\S]*data-copy-text="Agency citation"/);
  assert.match(await (await get(sites)).text(), /href="\/discover\/data\?places=regional%3Ahrsa-health-center-sites" class="button primary">View 1,001 sites/);
  commons.prepare("DELETE FROM measures WHERE rowid=1").run();
  assert.match(await (await get(measures)).text(), />Explore 1 measure<\/a>/);
  commons.exec("DELETE FROM datasets");
  assert.doesNotMatch(await (await get(measures)).text(), /href="\/discover\/data\?dataset=/);
  const beforeRemoval = reads;
  directory.prepare("INSERT INTO regional_data_removals(id) VALUES(?)").run(measures);
  assert.equal((await get(measures)).status, 410);
  assert.equal(reads, beforeRemoval);
  assert.equal(regionalDataLinks({ id: measures }, false), "");
  assert.equal(regionalDataLinks({ id: "regional:unrelated" }, true), "");
  assert.match(regionalDataLinks({ id: measures }, true), /\?dataset=.*>Explore values/);
  assert.match(regionalDataLinks({ id: sites }, true), /\?places=.*>View sites/);
});
