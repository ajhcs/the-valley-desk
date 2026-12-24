import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import worker from "../worker.js";
import { rankedOverview, researchQuery, matchInsight, insightCap } from "../src/ingest/public-directory-research";
import { activeGroups, groupList, insightLine, similarListings, similarMatch } from "../src/ingest/public-directory-discover";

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

test("similar research keeps search order, skips excluded records and drops removals at once", async () => {
  const sqlite = new DatabaseSync(":memory:");
  const queries: string[] = [];
  const db = { prepare(sql: string) {
    queries.push(sql);
    const all = async (...args: (number | string)[]) => ({ results: sqlite.prepare(sql).all(...args) });
    return { all: () => all(), bind: (...args: (number | string)[]) => ({ all: () => all(...args) }) };
  } } as unknown as Parameters<typeof similarListings>[0];
  try {
    sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0046_research_directory.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0061_research_similar.sql", "utf8"));
    const add = (id: string, title: string, keywords = "") => sqlite.prepare(
      "INSERT INTO research_listings(id,kind,title,keywords,added,activity,topic,work_id,record,facets) VALUES(?,'publication',?,?,'2026-01-01','2026-01-01','',?,?,'[]')",
    ).run(id, title, keywords, id, JSON.stringify({ id, title, terms: [] }));
    add("a", "Glioma perfusion mapping");
    add("b", "Glioma perfusion mapping in tissue");
    add("c", "Perfusion of transplanted kidneys and their vessels over time");
    add("d", "Glioma perfusion mapping atlas");
    add("e", "Unrelated nursing workforce survey");
    const item = { kind: "publication", record: { id: "a", title: "Glioma perfusion mapping", terms: [] } } as unknown as Parameters<typeof similarListings>[1];
    const ids = async (exclude: string[] = []) => (await similarListings(db, item, exclude)).map((x) => x.record.id);
    assert.deepEqual(await ids(), ["d", "b", "c"]);
    assert.equal(queries.length, 1);
    assert.deepEqual(await ids(["b"]), ["d", "c"]);
    sqlite.exec("INSERT INTO publication_removals(id) VALUES('d')");
    assert.deepEqual(await ids(), ["b", "c"]);
  } finally { sqlite.close(); }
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
    assert.match(search, /Who works on this, among the \d+ matches:/);
    assert.match(search, /href="\/discover\/institution\/fixture-institute\?q=tissue"/);
    assert.doesNotMatch(await text("/discover/works"), /Who works on this/);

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

test("ranked overview preserves the count limit, exact facets, samples, ties and withdrawals", async () => {
  const sqlite = new DatabaseSync(":memory:");
  const queries: string[] = [];
  const db = {
    prepare(sql: string) {
      queries.push(sql);
      const all = async (...args: (number | string)[]) => ({ results: sqlite.prepare(sql).all(...args) });
      return { all, bind: (...args: (number | string)[]) => ({ all: () => all(...args) }) };
    },
  };
  try {
    sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0046_research_directory.sql", "utf8"));
    const add = sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,'2026','2025-04-01','oncology',?,'',?,?)");
    const params = new URLSearchParams("q=therapy");
    const compare = async (p = params) => {
      queries.length = 0;
      const shared = await rankedOverview(db, p, []);
      assert.ok(shared);
      assert.equal(queries.length, 1);
      assert.equal((queries[0].match(/research_search MATCH/g) ?? []).length, 1);
      const base = await researchQuery(db, p, []);
      assert.deepEqual(shared.result, { ...base, counts: base.counts.map(row => ({ ...row })) });
      if (base.total > 2 && base.total <= insightCap) {
        assert.deepEqual(shared.insight, await matchInsight(db, p, []));
      } else {
        assert.equal(shared.insight, undefined);
        const groups = await activeGroups(db, p, []);
        assert.equal(shared.groups.sampled, groups.sampled);
        for (const field of ["institution", "county"] as const) {
          const rows = [...shared.groups.counts[field]!].map(([value, n]) => ({ value, n }));
          assert.deepEqual(rows.sort((a, b) => b.n - a.n || a.value.localeCompare(b.value)), groups[field]);
        }
      }
      return base;
    };
    const id = (i: number) => "test-" + String(i).padStart(5, "0");
    let n = 0;
    for (const size of [0, 1, 2, 3, 23, 24, 25, 399, 400, 401, 599, 600, 601, 1999, 2000, 2001, 2050]) {
      while (n < size) {
        n++;
        const kind = n % 7 ? "publication" : "study";
        const record = { id: id(n), open_access: n % 5 ? null : { url: "https://example.org" } };
        const facets = { institution: ["org" + n % 3], county: [n % 2 ? "bucks" : "camden"], topic: ["oncology"] };
        add.run(id(n), kind, n === 2050 ? "therapy ".repeat(12) : "therapy research study",
          id(n === 2 ? 1 : n), JSON.stringify(record), JSON.stringify(facets));
      }
      const page = await compare();
      assert.equal(page.total, Math.min(size, 2000));
      assert.equal(page.more, size > 2000);
      if (size === 2050) assert.equal(page.items[0].record.id, id(2050));
    }
    sqlite.exec("ANALYZE");
    await compare(new URLSearchParams("q=therapy&kind=publication&county=camden"));
    await compare(new URLSearchParams("q=therapy&kind=study&sort=relevance"));
    sqlite.prepare("INSERT INTO publication_removals(id) VALUES (?)").run(id(2050));
    const after = await compare();
    assert.ok(after.items.every(item => item.record.id !== id(2050)));
    // Insert ID-first records last, with exactly the same score. Stopping at
    // the probe limit would lose both their page positions and their facets.
    for (let i = 0; i < 30; i++) {
      const key = "aaa-" + id(i);
      add.run(key, "publication", "therapy research study", key, JSON.stringify({ id: key }),
        JSON.stringify({ institution: ["late"], county: ["bucks"], topic: ["oncology"] }));
    }
    const tied = await compare();
    assert.equal(tied.items[0].record.id, "aaa-" + id(0));
    // Now a complete high-score group fits inside the probe. Its last
    // members win by ID even though they lie beyond the count cutoff.
    for (let i = 0; i < 450; i++) {
      const key = "winner-" + id(449 - i);
      add.run(key, "publication", "therapy ".repeat(12), key, JSON.stringify({ id: key }),
        JSON.stringify({ institution: [i < 50 ? "outside" : "inside"], county: ["bucks"], topic: ["oncology"] }));
    }
    const ranked = await compare();
    assert.equal(ranked.items[0].record.id, "winner-" + id(0));
    await compare(new URLSearchParams("q=therapy&topic=oncology&kind=publication"));
    queries.length = 0;
    for (const qs of ["", "q=++", "q=therapy&page=2", "q=therapy&sort=name", "q=therapy&sort=original"])
      assert.equal(await rankedOverview(db, new URLSearchParams(qs), []), undefined);
    assert.equal(queries.length, 0);
    sqlite.exec("DROP TABLE publication_removals");
    await assert.rejects(rankedOverview(db, params, []), /publication_removals/);
  } finally {
    sqlite.close();
  }
});
