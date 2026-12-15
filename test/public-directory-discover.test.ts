import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import worker from "../worker.js";
import { groupList, insightLine, similarMatch } from "../src/ingest/public-directory-discover";

const origin = "https://thevalleydesk.org";

test("co-occurrence counts never link to a different institution or county scope", () => {
  const names = { county: String, institution: String, topic: String };
  const groups = { institution: [{ value: "partner", n: 3 }], county: [{ value: "bucks", n: 4 }], sampled: 6 };
  const params = new URLSearchParams("kind=study&institution=parent&q=sample");
  const strip = groupList(groups, names, params, true);
  assert.match(strip, /<li>partner <span class="n">3/);
  assert.match(strip, /county\/bucks\?kind=study&amp;institution=parent&amp;q=sample/);
  params.set("county", "camden");
  assert.doesNotMatch(groupList(groups, names, params, true), /href=/);
  const insight = { counts: { institution: new Map([["partner", 3]]) }, publications: 0, open: 0, years: new Map() };
  assert.equal(insightLine(insight, names, { path: "/discover/works", params, chosen: ["parent"], thisYear: 2026 }), "");
});

test("similarity queries keep distinctive words and drop generic ones", () => {
  const match = similarMatch(
    "Consensus Recommendations on Sickle Cell Disease Health Maintenance",
    ["Humans", "Anemia, Sickle Cell", "Adolescent", "Child, Preschool"],
  )!;
  assert.match(match, /"sickle"/);
  assert.match(match, /"anemia"/);
  for (const generic of ["cell", "disease", "health", "humans", "adolescent", "preschool"]) {
    assert.doesNotMatch(match, new RegExp(`"${generic}"`), generic);
  }
  assert.ok(match.split(" OR ").length <= 8);
  assert.equal(similarMatch("A study of the data", ["Humans"]), undefined);
  // Quotes keep FTS syntax inert.
  assert.doesNotMatch(similarMatch('Tumour "NEAR" -OR- grading AND staging', [])!, /(^|\s)(NEAR|AND)(\s|$)/);
});

test("pages offer similar research, who works on a search, partners and recent publications", async () => {
  const dir = mkdtempSync(join(process.cwd(), "node_modules", ".discover-"));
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
  const text = async (path: string) => {
    const response = await worker.fetch(new Request(origin + path), env, {});
    assert.equal(response.status, 200, path);
    return response.text();
  };
  try {
    sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0046_research_directory.sql", "utf8"));
    const input = join(dir, "papers.jsonl"), refs = join(dir, "refs.json");
    writeFileSync(input, execFileSync("python3", ["ops/research-fixture.py", "--count", "30"], { maxBuffer: 1 << 26 }));
    writeFileSync(refs, execFileSync("python3", ["ops/research-fixture.py", "--institutions"]));
    sqlite.exec(execFileSync("python3", ["ops/load-research.py", "--publications", input, "--institutions", refs], { encoding: "utf8", maxBuffer: 1 << 26 }));
    sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));

    const id = "doi:10.9999/fixture/4";
    const publication = await text("/discover/publication/" + encodeURIComponent(id));
    assert.match(publication, /Similar research in the Delaware Valley/);
    const similar = publication.slice(publication.indexOf('id="similar-title"'));
    assert.ok(!similar.split("Recent ")[0].includes(`/discover/publication/${encodeURIComponent(id)}"`), "a record is not similar to itself");

    const search = await text("/discover/works?q=tissue");
    assert.match(search, /Who works on this:/);
    assert.match(search, /href="\/discover\/institution\/fixture-institute\?q=tissue"/);
    assert.doesNotMatch(await text("/discover/works"), /Who works on this:/);

    // A search is ordered by relevance by default and lists exactly the listings the date order does.
    const ids = async (path: string) => {
      const all: string[] = [];
      let total = 0;
      for (let page = 1; ; page++) {
        const body = await (await worker.fetch(new Request(origin + path + "&page=" + page), env, {})).json();
        total = body.total_pages ? body.record_total : 0;
        all.push(...(body.listings as { record: { id: string } }[]).map((l) => l.record.id));
        if (page >= body.total_pages) break;
      }
      return { total, ids: all };
    };
    for (const filter of ["", "&kind=publication", "&county=camden", "&label=listed", "&added_from=2026"]) {
      const relevance = await ids("/api/directory/listings?q=tissue" + filter);
      const dated = await ids("/api/directory/listings?q=tissue&sort=added" + filter);
      assert.equal(relevance.total, dated.total, filter);
      assert.equal(relevance.ids.length, relevance.total, "every page is full and nothing repeats " + filter);
      assert.deepEqual([...relevance.ids].sort(), [...dated.ids].sort(), filter);
    }
    assert.match(search, /<option value="relevance">Relevance<\/option>/);

    // Partner institutions come from the stored refresh and link to the partner's page.
    sqlite.prepare("INSERT INTO research_summary_partners VALUES('fixture-institute','upenn',12)").run();
    sqlite.exec("DROP TABLE research_summary_dataset_partners");
    const institution = await text("/discover/institution/fixture-institute");
    assert.match(institution, /Shares the most research with/);
    assert.match(institution, /href="\/discover\/institution\/upenn"/);

    const home = await text("/");
    assert.match(home, /<form class="home-search" role="search" action="\/discover\/search" method="get">/);
    // Directions link to filters and print their counts, including when all the values are equal.
    assert.match(home, /<section class="home-door door-publication"[\s\S]*?<p class="door-by">By topic<\/p><ul class="door-rows"><li(?: style="--share:100.00%")?><a href="\/discover\/works\?kind=publication&amp;topic=/);
    assert.match(home, /<h2 id="home-institutions-title">/);
    assert.match(home, /<a class="c-34007" href="\/discover\/county\/camden" aria-label="Camden County, New Jersey, [\d,]+ listings?">/);
    assert.equal(home.match(/<g role="listitem" data-tone="[0-4]"><a class="c-\d+" href="\/discover\/county\/[a-z]+" aria-label="[^"]+">/g)?.length, 9);
    assert.doesNotMatch(home.match(/<g class="county-layer[\s\S]*?<g class="county-rings"/)![0], /tabindex|<a [^>]*aria-hidden/);
    assert.match(home, /href="\/discover\/new">What’s new</);
    // The masthead names the kinds that are public; studies and datasets are not loaded here.
    const nav = (page: string) => page.match(/<nav class="desk-primary"[^>]*>([\s\S]*?)<\/nav>/)![1];
    assert.deepEqual([...nav(home).matchAll(/>([^<]+)<\/a>/g)].map((m) => m[1]), ["Publications", "Software", "About"]);
    assert.match(nav(await text("/discover/works?kind=publication")), /<a href="\/discover\/works\?kind=publication" aria-current="page">/);
    assert.match(nav(publication), /<a href="\/discover\/works\?kind=publication" aria-current="true">/);
    assert.match(nav(await text("/discover/methodology")), /<a href="\/discover\/methodology" aria-current="page">About<\/a>/);
    const about = await text("/discover/methodology");
    assert.match(about, /<h1>About The Valley Desk<\/h1>[\s\S]*I started The Valley Desk[\s\S]*Cole Lyons<\/a>, founder/);
    for (const id of ["coverage", "regional-evidence", "corrections", "citing", "data"]) {
      assert.ok(about.includes(`href="#${id}"`) && about.includes(`id="${id}"`), id);
    }
    // The full skyline and supporters stand on the home page only; other pages have the strip.
    assert.match(home, /<footer class="directory-chrome desk-footer">/);
    assert.match(publication, /<footer class="directory-chrome desk-footer is-strip">/);
    assert.doesNotMatch(publication, /footer-patrons/);
    assert.doesNotMatch(home, /Publication dates run from/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
