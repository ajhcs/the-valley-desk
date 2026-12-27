import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import worker from "../worker.js";
import { cacheKey } from "../src/ingest/public-directory-cache";

const origin = "https://thevalleydesk.org";

function schemaOf(html: string) {
  const match = /<script id="directory-schema" type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(match, "JSON-LD present");
  const value = JSON.parse(match[1]);
  assert.equal(value["@context"], "https://schema.org");
  return (value["@graph"] ?? [value]) as Record<string, any>[];
}

test("attribution only affects the incoming navigation while filters, cursors and revisions still separate cache entries", () => {
  const path = "/discover/works?county=camden&county=bucks&q=C%2B%2B&page=2&after=2026%7Edoi%3A1";
  const key = (query: string, revision = "r1", variant = "page") =>
    cacheKey(new Request(origin + query), revision, variant).url;
  const tagged = new Request(origin + path + "&utm_source=chatgpt&utm_campaign=paper&gclid=ui&fbclid=ref&msclkid=link");
  assert.equal(cacheKey(tagged, "r1", "page").url, key(path));
  assert.match(tagged.url, /utm_source=chatgpt/);
  for (const change of ["&county=chester", "&unknown=1", "&sort=name"]) assert.notEqual(key(path), key(path + change));
  assert.notEqual(key(path), key(path.replace("after=", "before=")));
  assert.notEqual(key(path), key(path, "r2"));
  assert.notEqual(key(path), key(path, "r1", "fragment"));
  assert.notEqual(key("/api/directory/listings"), key("/api/directory/listings?utm_source=test"));
});

test("landing pages answer in computed sentences and carry matching metadata", async () => {
  const dir = mkdtempSync(join(process.cwd(), "node_modules", ".research-seo-"));
  const sqlite = new DatabaseSync(":memory:");
  const env = {
    DIRECTORY_PUBLIC_ENABLED: "true",
    PUBLICATIONS_PUBLIC_ENABLED: "true",
    VALLEY_DESK_DB: {
      prepare(sql: string) {
        const all = (...args: (number | string)[]) => ({ results: sqlite.prepare(sql).all(...args) });
        return { all: () => all(), bind: (...args: (number | string)[]) => ({ all: () => all(...args) }) };
      },
    },
  };
  const get = (path: string) => worker.fetch(new Request(origin + path), env, {});
  const text = async (path: string) => (await get(path)).text();
  try {
    sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0046_research_directory.sql", "utf8"));
    const input = join(dir, "papers.jsonl"), refs = join(dir, "refs.json");
    writeFileSync(input, execFileSync("python3", ["ops/research-fixture.py", "--count", "30"]));
    writeFileSync(refs, execFileSync("python3", ["ops/research-fixture.py", "--institutions"]));
    sqlite.exec(execFileSync("python3", ["ops/load-research.py", "--publications", input, "--institutions", refs], { encoding: "utf8" }));
    const works = sqlite.prepare("SELECT count(DISTINCT group_id) n FROM research_visible WHERE kind='publication'").get()!.n as number;

    const institution = await text("/discover/institution/fixture-institute");
    assert.match(institution, new RegExp(`Fictional Estuary Research Institute has ${works} publications`));
    assert.match(institution, /<link rel="canonical" href="https:\/\/thevalleydesk.org\/discover\/institution\/fixture-institute">/);
    assert.match(institution, /<link rel="alternate" type="application\/rss\+xml" title="Additions: Fictional Estuary Research Institute" href="\/discover\/updates.xml\?institution=fixture-institute">/);
    assert.doesNotMatch(institution, /<meta name="robots"/);
    const [collection, crumbs] = schemaOf(institution);
    assert.equal(collection["@type"], "CollectionPage");
    assert.equal(collection.about["@type"], "ResearchOrganization");
    assert.equal(collection.about.location[0].address.addressLocality, "Camden");
    assert.equal(collection.mainEntity.numberOfItems, works);
    assert.equal(collection.mainEntity.itemListElement.length, 24);
    assert.equal(crumbs["@type"], "BreadcrumbList");
    const description = /<meta name="description" content="([^"]+)"/.exec(institution)![1];
    assert.match(description, new RegExp(`has ${works} publications`));

    const profile = "/discover/institution/fixture-institute";
    const tagged = await text(profile + "?utm_source=example&fbclid=test");
    assert.doesNotMatch(tagged, /utm_source|fbclid/);
    assert.match(tagged, /Fictional Estuary Research Institute has/);
    assert.match(tagged, /href="\/discover\/institution\/fixture-institute\?page=2" rel="next"/);
    const second = await text(profile + "?institution=bad&page=2&institution=fixture-institute");
    assert.match(second, /href="\/discover\/institution\/fixture-institute" rel="prev"/);
    assert.match(second, /rel="canonical" href="https:\/\/thevalleydesk.org\/discover\/institution\/fixture-institute\?page=2"/);
    assert.match(second, /type="application\/json" href="\/api\/directory\/listings\?institution=fixture-institute&amp;page=2&amp;sort=activity"/);
    for (const shown of [institution, second]) {
      const link = /type="application\/json" href="([^"]+)"/.exec(shown)![1].replaceAll("&amp;", "&");
      const json = JSON.parse(await text(link)) as { listings: { record: { id: string } }[] };
      const items = schemaOf(shown)[0].mainEntity.itemListElement as { url: string }[];
      assert.deepEqual(json.listings.map(i => i.record.id), items.map(i => decodeURIComponent(i.url.split("/").at(-1)!)));
    }
    const byDate = await text(profile + "?date_from=2025&county=camden");
    assert.match(byDate, /href="\/discover\/institution\/fixture-institute\?county=camden">Published or updated/);
    assert.doesNotMatch(byDate, /href="\/discover\/institution\/fixture-institute\?[^"]*institution=/);

    // An alias or name reaches the same page and names the reference ID as canonical.
    assert.match(await text("/discover/institution/fictional-estuary-research-institute"), /rel="canonical" href="https:\/\/thevalleydesk.org\/discover\/institution\/fixture-institute"/);

    const county = await text("/discover/county/camden");
    assert.match(county, /with a recorded connection to Camden County, New Jersey/);
    assert.equal(schemaOf(county)[0].about["@type"], "AdministrativeArea");

    // Publications alone is the publications landing page; its later pages are listings like any other.
    assert.doesNotMatch(await text("/discover/works?kind=publication"), /<meta name="robots"/);
    for (const path of ["/discover/works?q=imaging", "/discover/institution/fixture-institute?page=2", "/discover/works?kind=publication&sort=name"]) {
      const html = await text(path);
      assert.match(html, /<meta name="robots" content="noindex, follow">/, path);
      schemaOf(html);
    }
    const filtered = await text("/discover/works?q=imaging&county=camden&kind=publication");
    assert.match(filtered, /<h1 class="sr-only">Publications matching “imaging” in Camden County<\/h1>/);
    assert.match(filtered, /rel="canonical" href="https:\/\/thevalleydesk.org\/discover\/works\?county=camden&amp;kind=publication&amp;q=imaging"/);

    const record = JSON.parse(execFileSync("python3", ["ops/research-fixture.py", "--count", "4"], { encoding: "utf8" }).trim().split("\n")[3]);
    const publication = await text("/discover/publication/" + encodeURIComponent(record.id));
    assert.match(publication, /<meta name="citation_title" content="Retracted tissue study 3">/);
    assert.match(publication, /<meta name="citation_doi" content="10.9999\/fixture\/3">/);
    assert.match(publication, /<meta name="citation_publication_date" content="2026\/10">/);
    assert.equal((publication.match(/name="citation_author"/g) ?? []).length, record.authors.length);
    assert.match(publication, /<meta property="og:type" content="article">/);
    const [item, trail] = schemaOf(publication);
    assert.equal(item["@type"], "ItemPage");
    assert.equal(item.mainEntity["@type"], "ScholarlyArticle");
    assert.equal(item.mainEntity.author.length, record.authors.length);
    assert.deepEqual(item.mainEntity.identifier, [{ "@type": "PropertyValue", propertyID: "DOI", value: "10.9999/fixture/3" }]);
    assert.deepEqual(trail.itemListElement.map((c: { name: string }) => c.name), ["Directory", "Medical imaging", "Retracted tissue study 3"]);
    // Only terms that the page shows appear as keywords.
    for (const term of item.mainEntity.keywords ?? []) assert.ok(publication.includes(term), term);

    sqlite.prepare("UPDATE research_listings SET record=json_set(record,'$.published',NULL),activity='' WHERE id=?").run(record.id);
    const undated = await text("/discover/publication/" + encodeURIComponent(record.id) + "?date-check=1");
    assert.match(undated, /<meta name="citation_title" content="Retracted tissue study 3">/);
    assert.doesNotMatch(undated, /name="citation_publication_date"/);
    assert.equal(schemaOf(undated)[0].mainEntity.datePublished, undefined);

    const home = await text("/");
    const [site, catalog] = schemaOf(home);
    assert.equal(site.potentialAction.target.urlTemplate, origin + "/discover/search?q={search_term_string}");
    assert.equal(catalog["@type"], "DataCatalog");
    assert.match(home, /<h2 id="door-publication"><a href="\/discover\/works\?kind=publication">Publications/);
    assert.match(home, /href="\/discover\/institution\/fixture-institute"/);

    const directory = await text("/discover/sitemap/directory.xml");
    assert.match(directory, /<loc>https:\/\/thevalleydesk.org\/discover\/institution\/fixture-institute<\/loc>/);
    assert.match(await text("/discover/sitemap/1.xml"), /<lastmod>2026-11-19<\/lastmod>/);

    const robots = await text("/robots.txt");
    for (const agent of ["*", "OAI-SearchBot", "ClaudeBot", "PerplexityBot", "Google-Extended"]) assert.match(robots, new RegExp(`^User-agent: ${agent.replace("*", "\\*")}$`, "m"));
    assert.doesNotMatch(robots, /^Disallow: \/$/m);
    assert.match(robots, /^Sitemap: https:\/\/thevalleydesk.org\/sitemap.xml$/m);
    const llms = await text("/llms.txt");
    assert.match(llms, /\[Medical imaging\]\(https:\/\/thevalleydesk.org\/discover\/topic\/medical-imaging\)/);
    assert.match(llms, /\[Camden County, NJ\]\(https:\/\/thevalleydesk.org\/discover\/county\/camden\)/);
    assert.match(llms, /Publication JSON/);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
