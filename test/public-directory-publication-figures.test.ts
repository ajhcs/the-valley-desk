import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import worker from "../worker.js";
import { chartMonths, monthChart } from "../src/ingest/public-directory-publications";
import { countyGlyph, countyGlyphShapes } from "../src/ingest/public-directory-glyph";
import { markedTitle } from "../src/ingest/public-directory-ui";

const origin = "https://thevalleydesk.org";

test("a month chart starts where publications do and stops at the current month", () => {
  const months = new Map([["2019-03", 1], ["2025-01", 40], ["2025-02", 60], ["2025-08", 55], ["2026-11", 50], ["2027-01", 9], ["bad", 4]]);
  const keys = chartMonths(months, "2026-12-02");
  assert.equal(keys[0], "2025-01", "a thin early tail is left out");
  assert.equal(keys.at(-1), "2026-11", "a future month is left out");
  const chart = monthChart(months, "2026-12-02", { name: "Publications by month" });
  assert.equal(chart.match(/<i style="--v:/g)?.length, keys.length);
  assert.match(chart, /aria-label="Publications by month: 205 dated January 2025 to November 2026\. Busiest month: February 2025, 60\."/);
  assert.match(chart, /<a href="\/discover\/works\?kind=publication&amp;date_from=2025&amp;date_to=2025">2025<\/a>/);
  assert.equal(monthChart(new Map([["2026-11", 3]]), "2026-12-02", { name: "x" }), "", "too few months to chart");
  assert.doesNotMatch(chart, /partial month/);
  const partial = monthChart(months, "2026-11-19", { name: "Publications by month" });
  assert.match(partial, /class="is-partial"><b>Nov 2026 · 50 so far/);
  assert.match(partial, /November 2026 is a partial month/);
});

test("titles mark searched words at the start of a word and escape everything else", () => {
  assert.equal(markedTitle("Imaging <b> of tissue & reimaging", ["imag", "tissue"]), "<mark>Imag</mark>ing &lt;b&gt; of <mark>tissue</mark> &amp; reimaging");
  assert.equal(markedTitle("A (b) study", ["a", "b"]), "A (b) study", "one-letter words mark nothing");
  assert.equal(markedTitle("C++ (beta)", ["c++", "(beta"]), "<mark>C++</mark> <mark>(beta</mark>)", "punctuation in a word is matched literally");
  assert.equal(markedTitle("Plain <title>"), "Plain &lt;title&gt;");
});

test("a county glyph fills the counties a listing names", () => {
  assert.equal(countyGlyph([]), "");
  assert.equal(countyGlyph(["Atlantis"]), "");
  const glyph = countyGlyph(["Camden", "philadelphia", "Camden"]);
  assert.match(glyph, /aria-label="Camden, Philadelphia counties"/);
  assert.equal(glyph.match(/<use class="on"/g)?.length, 2);
  assert.equal(countyGlyphShapes.match(/<path id="cg-\d{5}"/g)?.length, 9);
  assert.ok(countyGlyphShapes.length < 2500, "the shared outlines stay small");
});

test("publication figures drive the home page, the publications landing page, filters and connections", async () => {
  const dir = mkdtempSync(join(process.cwd(), "node_modules", ".figures-"));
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
  const text = async (path: string) => {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    return response.text();
  };
  try {
    sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0046_research_directory.sql", "utf8"));
    const second = { id: "fixture-college", name: "Fictional Delta College", aliases: [], parent: null, kind: "university", ror: null, homepage: "https://example.org/college", outside: true, sites: [] };
    const first = JSON.parse(execFileSync("python3", ["ops/research-fixture.py", "--institutions"], { encoding: "utf8" }));
    // Thirty publications, one every twenty days back from today: a third name three counties, half are
    // open access, and every fourth is shared with a second institution.
    const papers = execFileSync("python3", ["ops/research-fixture.py", "--count", "30"], { encoding: "utf8", maxBuffer: 1 << 26 })
      .trim().split("\n").map((line, i) => {
        const record = JSON.parse(line);
        record.published = new Date(Date.now() - i * 20 * 86400000).toISOString().slice(0, 10);
        record.counties = i % 3 === 0 ? ["Camden", "Philadelphia", "Bucks"] : i % 3 === 1 ? ["Camden"] : [];
        record.open_access = i % 2 ? { url: "https://example.org/open/" + i, status: "gold", license: null } : null;
        record.institutions = i % 4 === 0 ? [first.id, second.id] : [first.id];
        record.venue = i % 5 === 0 ? "Delta Letters" : "Estuary Methods";
        record.terms = ["Humans", i % 2 ? "Tissue Engineering" : "Tomography"];
        if (i === 0) record.terms.push("Artificial intelligence", "Artificial Intelligence");
        if (i === 1) record.terms.push("Artificial intelligence");
        record.published_as = record.preprint_of = null;
        return record;
      });
    const input = join(dir, "papers.jsonl"), refs = join(dir, "refs.json");
    writeFileSync(input, papers.map((record) => JSON.stringify(record)).join("\n") + "\n");
    writeFileSync(refs, [first, second].map((ref) => JSON.stringify(ref)).join("\n") + "\n");
    sqlite.exec(execFileSync("python3", ["ops/load-research.py", "--publications", input, "--institutions", refs], { encoding: "utf8", maxBuffer: 1 << 26 }));

    // Before the summaries exist the pages leave the figures out and still render.
    assert.doesNotMatch(await text("/"), /home-activity/);
    assert.doesNotMatch(await text("/discover/works?kind=publication"), /pub-overview/);
    assert.equal((await get("/discover/connections")).status, 404);

    sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
    const stored = (field: string, value = "", other = "") =>
      (sqlite.prepare("SELECT n FROM research_summary_publications WHERE field=? AND value=? AND other=?").get(field, value, other) as { n: number } | undefined)?.n;
    const visible = sqlite.prepare("SELECT count(DISTINCT group_id) n FROM research_visible WHERE kind='publication'").get() as { n: number };
    assert.equal(stored("total"), visible.n);
    assert.equal(stored("open"), papers.filter((p) => p.open_access).length);
    assert.equal(stored("multi"), papers.filter((p) => p.counties.length > 1).length);
    assert.equal(stored("county-pair", "bucks", "camden"), papers.filter((p) => p.counties.length > 1).length);
    assert.equal(stored("root-pair", "fixture-college", "fixture-institute"), papers.filter((p) => p.institutions.length > 1).length);
    assert.equal(stored("journals"), 2);
    assert.equal(stored("term", "Artificial Intelligence"), 2, "one work can name more than one capitalization");
    assert.equal(stored("term", "Artificial intelligence"), undefined);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM sqlite_master WHERE name='research_summary_publication_base'").get()!.n, 0, "the working table is dropped");

    const home = await text("/");
    assert.match(home, /<h2 id="home-activity-title" class="sr-only">Research activity<\/h2>/);
    // The kinds of listing lead as figures, each a link to its listings.
    assert.match(home, /<nav class="home-kinds"[^>]*>\s*<ul><li class="tally-publication"><a href="[^"]*kind=publication"><strong>30<\/strong><span>Publications<\/span>/);
    assert.doesNotMatch(home, /class="figure-band"/);
    assert.doesNotMatch(home, /class="month-chart/);
    assert.match(home, /href="\/discover\/connections\?pair=county&amp;left=bucks&amp;right=camden">10 publications name both Bucks and Camden counties/);
    assert.match(home, /href="\/discover\/new\?date_from=\d{4}-\d\d-\d\d&amp;date_to=\d{4}-\d\d-\d\d">1 new or updated/);
    assert.ok(home.indexOf('id="directory-search"') > 0 && home.indexOf('id="directory-search"') < home.indexOf('class="county-map"'));
    assert.match(home, /Recently published/);
    assert.ok(home.indexOf("home-spotlight") > 0 && home.indexOf("home-spotlight") < home.indexOf("Recently published"));
    assert.equal(home.match(/<li class="record record-publication/g)?.length, 6);
    assert.match(home, /Most studied since [A-Z][a-z]+ \d{4}/);
    assert.match(home, /q=Tissue%20Engineering&amp;date_from=\d{4}-\d\d-\d\d">Tissue Engineering<\/a>&nbsp;<span>\d+<\/span>/);
    assert.doesNotMatch(home.slice(home.indexOf("subject-list")), />Humans</, "general headings are left out");
    sqlite.exec("INSERT INTO research_summary_publications VALUES('term','Artificial intelligence','',1)");
    assert.doesNotMatch((await text("/")).slice(home.indexOf("subject-list")), />Artificial intelligence<\/a>/i, "old snapshots never add overlapping counts");
    sqlite.exec("DELETE FROM research_summary_publications WHERE field='term' AND value='Artificial intelligence'");
    // The glyph's outlines are on the page once, and each row points at them.
    assert.equal(home.match(/class="county-glyph-shapes"/g)?.length, 1);
    assert.match(home, /<svg class="county-glyph" viewBox="[^"]+" role="img" aria-label="Camden, Philadelphia, Bucks counties">/);

    const landing = await text("/discover/works?kind=publication");
    assert.match(landing, /<h1>Publications<\/h1>/);
    assert.ok(landing.indexOf('id="research-form"') < landing.indexOf('class="pub-overview"'));
    assert.match(landing, /href="#overview">Overview<\/a><a href="#browse-papers">Browse papers/);
    assert.equal(landing.match(/class="pub-secondary"/g)?.length, 2);
    assert.match(landing, /class="more-institutions" hidden aria-expanded="false">\+1/);
    assert.match(landing, /Verified affiliation/);
    assert.doesNotMatch(landing, /<meta name="robots" content="noindex/);
    assert.match(landing, /<link rel="canonical" href="https:\/\/thevalleydesk\.org\/discover\/works\?kind=publication">/);
    assert.match(landing, /<dt>Cross-county<\/dt><dd><strong>10<\/strong>/);
    assert.match(landing, /<h2>Publications by month<\/h2>/);
    assert.match(landing, /class="month-chart is-compact"/);
    assert.match(landing, /is a partial month/);
    for (const heading of ["Topics", "Institutions", "Journals"]) assert.match(landing, new RegExp(`<section class="bar-list"><h3>${heading}</h3>`));
    assert.match(landing, /<a href="\/discover\/institution\/fixture-institute">Fictional Estuary Research Institute<\/a><span class="bar-n">30<\/span>/);
    assert.match(landing, /<span class="bar-name">Delta Letters<\/span><span class="bar-n">6<\/span>/);
    // Each filter choice says how many publications it keeps.
    assert.match(landing, /<option value="camden">Camden \(20\)<\/option>/);
    assert.match(landing, /<option value="fixture-college">Fictional Delta College \(8\)<\/option>/);
    assert.doesNotMatch(landing, /<option value="chester">/, "a choice that keeps nothing is left out");
    // The second page is a plain listing.
    const later = await text("/discover/works?kind=publication&page=2");
    assert.doesNotMatch(later, /pub-overview/);
    assert.match(later, /<meta name="robots" content="noindex, follow">/);

    // A filtered view counts its own matches and says who is most active in it.
    const search = await text("/discover/works?q=tissue&county=camden");
    const matched = papers.filter((p) => /tissue/i.test(p.title + " " + p.terms.join(" ")) && p.counties.includes("Camden"));
    assert.match(search, /Who works on this:/);
    assert.match(search, new RegExp(`href="/discover/institution/fixture-institute\\?q=tissue&amp;county=camden">Fictional Estuary Research Institute</a> <span class="n">${matched.length}</span>`));
    assert.match(search, /Distinct works per institution among the \d+ matches/);
    assert.match(search, /class="mini-bars" role="img" aria-label="Publications by year: /);
    assert.match(search, new RegExp(`${Math.round((matched.filter((p) => p.open_access).length / matched.length) * 100)}% of publications open access`));
    assert.doesNotMatch(search, /Most active:/, "a search already names its institutions");
    assert.match(search, /<mark>[Tt]issue<\/mark>/);
    // The county filter is in use, so it offers every county without counts; the others are counted.
    assert.match(search, /<option value="chester">Chester<\/option>/);
    assert.match(search, /<option value="fixture-college">Fictional Delta College \(\d+\)<\/option>/);
    // A filtered view without search words leads with the most active institutions.
    const filtered = await text("/discover/works?kind=publication&county=camden");
    assert.match(filtered, /<p class="insight"><span><b>Most active:<\/b> <a href="\/discover\/works\?kind=publication&amp;county=camden&amp;institution=fixture-institute">Fictional Estuary Research Institute<\/a> <span class="n">20<\/span>/);

    const connections = await text("/discover/connections");
    assert.match(connections, /<h1>Connections<\/h1>/);
    assert.match(connections, /<dt>Cross-county publications<\/dt><dd><strong>10<\/strong><span>50% of those that name a county<\/span>/);
    assert.match(connections, /<caption class="sr-only">Publications shared between each pair of counties<\/caption>/);
    assert.match(connections, /<th scope="row"><a href="\/discover\/county\/camden">Camden<\/a><\/th>/);
    assert.match(connections, /<caption class="sr-only">Publications shared between each pair of institutions<\/caption>/);
    assert.match(connections, /Recent work across three or more counties/);
    assert.ok(connections.match(/<li class="record record-publication/g)!.length >= 1);
    assert.match(landing, /href="\/discover\/connections"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
