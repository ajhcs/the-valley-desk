import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import worker from "../worker.js";
import { researchActivityView } from "../src/data/commons-research";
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
  assert.match(chart, /aria-label="Publications by month from January 2025 to November 2026\. Highest count in February 2025, 60\."/);
  assert.match(chart, /<a href="\/discover\/works\?kind=publication&amp;date_from=2025&amp;date_to=2025">2025<\/a>/);
  assert.equal(monthChart(new Map([["2026-11", 3]]), "2026-12-02", { name: "x" }), "", "too few months to chart");
  assert.doesNotMatch(chart, /partial month/);
  assert.match(chart, /<summary>Monthly counts<\/summary>/);
  assert.match(chart, /<th scope="row">February<\/th><td>60<\/td><td>0<\/td>/);
  const partial = monthChart(months, "2026-11-19", { name: "Publications by month" });
  assert.match(partial, /class="is-partial"><b>Nov 2026 · 50 so far/);
  assert.match(partial, /class="is-partial"><b>Oct 2026 · \d+ · still filling in/);
  assert.match(partial, /October 2026 and November 2026 are still filling in\./);
  assert.match(chart, /November 2026 is still filling in\./);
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

test("publication totals count a visible work once in each of its scopes and types", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  db.exec(readFileSync("migrations/0046_research_directory.sql", "utf8"));
  const insert = db.prepare(`INSERT INTO research_listings VALUES(?,?,?,'2026-01-01','2025-01-01','t',?,'',?,?)`);
  const add = (id: string, work: string, type: string | null, county: string, kind = "publication") =>
    insert.run(id, kind, id, work, JSON.stringify({ type }),
      JSON.stringify({ institution: ["i"], topic: ["t"], county: [county], label: ["x"] }));
  add("a", "a", "article", "Camden");
  add("b", "a", "article", "Camden");
  add("c", "a", "preprint", "Bucks");
  add("d", "d", null, "Camden");
  add("e", "e", "article", "Bucks");
  add("f", "f", "review", "Bucks", "dataset");
  const refresh = readFileSync("ops/research-summary.sql", "utf8");
  const rows = (sql: string) => db.prepare(sql).all().map(row => Object.values(row));
  for (const removed of [false, true]) {
    if (removed) db.exec("INSERT INTO publication_removals(id) VALUES('e')");
    db.exec(refresh);
    const n = removed ? 2 : 3;
    assert.deepEqual(rows(`SELECT field,value,n FROM research_summary_publications
      WHERE field IN ('institution','topic','county','label','total') ORDER BY field,value`), [
      ["county", "Bucks", n - 1], ["county", "Camden", 2], ["institution", "i", n], ["topic", "t", n], ["total", "", n],
    ]);
    for (const table of ["research_summary_facets", "research_summary_facets_without_datasets"]) {
      assert.deepEqual(rows(`SELECT scope_field,scope_value,value,n FROM ${table} WHERE field='type' ORDER BY 1,2,3`), [
        ["", "", "article", n - 1], ["", "", "preprint", 1],
        ...(removed ? [] : [["county", "Bucks", "article", 1]]),
        ["county", "Bucks", "preprint", 1], ["county", "Camden", "article", 1],
        ["institution", "i", "article", n - 1], ["institution", "i", "preprint", 1],
        ["topic", "t", "article", n - 1], ["topic", "t", "preprint", 1],
      ]);
    }
  }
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
    assert.match(await text("/"), /<h2 id="door-publication">/);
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

    // Home points four ways and leaves the figures to the commons.
    const home = await text("/");
    assert.match(home, /<h1>Health research in the <span>Delaware Valley<\/span><\/h1>/);
    assert.ok(home.indexOf('id="directory-search"') < home.indexOf('class="home-doors"') && home.indexOf('class="home-doors"') < home.indexOf('class="county-map"'));
    assert.match(home, /<h2 id="door-publication"><a href="\/discover\/works\?kind=publication">Publications/);
    const visibleText = home.slice(home.indexOf("<main"), home.indexOf("</main>")).replace(/<title>[\s\S]*?<\/title>|<[^>]+>/g, " ");
    assert.match(visibleText, /\b30\b/, "counts are readable without hover");
    assert.match(home, /<tspan [^>]*>20<\/tspan>/, "layer labels include values");
    assert.match(home, /<g class="county-layer layer-publication"[\s\S]*?href="\/discover\/works\?kind=publication&amp;county=camden" aria-label="Camden County, New Jersey, 20 publications"/);
    assert.match(home, /href="\/discover\/works\?kind=publication&amp;institution=fixture-institute" title="Fictional Estuary Research Institute: 30 publications"/);

    const landing = await text("/discover/works?kind=publication");
    assert.match(landing, /<h1>Publications<\/h1>/);
    assert.doesNotMatch(landing, /pub-overview|figure-band|month-chart|publication-jumps/);
    // The server delivers an operable disclosure before scripts run. The
    // primary link stays visible and filtering for a folded link reveals it.
    assert.match(landing, /<div class="meta-where">[^]*?<a href="\/discover\/institution\/fixture-institute">[^<]+<\/a> <details class="more-institutions"><summary>\+1 <span class="sr-only">other institution<\/span><\/summary> <a href="\/discover\/institution\/fixture-college">[^<]+<\/a><\/details><\/div>/);
    assert.doesNotMatch(landing, /<details class="more-institutions" open/);
    const collegeResults = await text("/discover/works?kind=publication&institution=fixture-college");
    assert.equal(collegeResults.match(/<details class="more-institutions" open>/g)?.length, 8);
    assert.doesNotMatch(collegeResults, /<details class="more-institutions">/);
    assert.match(landing, /Verified affiliation/);
    assert.doesNotMatch(landing, /<meta name="robots" content="noindex/);
    assert.match(landing, /<link rel="canonical" href="https:\/\/thevalleydesk\.org\/discover\/works\?kind=publication">/);

    const { content: activity } = await researchActivityView(env as never);
    assert.match(activity, /<dt>Cross-county<\/dt><dd><strong>10<\/strong>/);
    assert.match(activity, /Of 20 with a county/);
    assert.match(activity, /10 works have no county on record/);
    assert.match(activity, /15 kind not stated/);
    assert.match(activity, /<h2>Publications by month<\/h2>/);
    assert.match(activity, /still filling in\./);
    for (const heading of ["Topics", "Institutions", "Venues"]) assert.match(activity, new RegExp(`<section class="bar-list"><h3>${heading}</h3>`));
    assert.match(activity, /<a href="\/discover\/works\?kind=publication&amp;institution=fixture-institute">Fictional Estuary Research Institute<\/a><span class="bar-n">30<\/span>/);
    assert.match(activity, /<span class="bar-name">Delta Letters<\/span><span class="bar-n">6<\/span>/);
    assert.match(activity, /<a href="\/discover\/works\?kind=publication">Publications<\/a><span class="bar-n">30<\/span>/);
    assert.match(activity, /Frequent subject headings since [A-Z][a-z]+ \d{4}/);
    assert.match(activity, /q=Tissue%20Engineering&amp;date_from=\d{4}-\d\d-\d\d">Tissue Engineering<\/a><span class="bar-n">\d+<\/span>/);
    assert.doesNotMatch(activity, />Humans</, "general headings are left out");
    sqlite.exec("INSERT INTO research_summary_publications VALUES('term','Artificial intelligence','',1)");
    assert.doesNotMatch((await researchActivityView(env as never)).content, />Artificial intelligence<\/a>/i, "old snapshots never add overlapping counts");
    sqlite.exec("DELETE FROM research_summary_publications WHERE field='term' AND value='Artificial intelligence'");
    assert.match((await researchActivityView({ ...env, PUBLICATIONS_PUBLIC_ENABLED: "false" } as never)).content, /not available/);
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
    assert.match(search, /Who works on this, among/);
    assert.match(search, new RegExp(`href="/discover/institution/fixture-institute\\?q=tissue&amp;county=camden">Fictional Estuary Research Institute</a> <span class="n">${matched.length}</span>`));
    assert.match(search, /Distinct works per institution\./);
    assert.match(search, /class="mini-bars" role="img" aria-label="Publications by year: /);
    assert.match(search, new RegExp(`${matched.filter((p) => p.open_access).length} of ${matched.length} publications have a free full-text link`));
    assert.doesNotMatch(search, /Most listings/, "a search already names its institutions");
    assert.match(search, /<mark>[Tt]issue<\/mark>/);
    // The county filter is in use, so it offers every county without counts; the others are counted.
    assert.match(search, /<option value="chester">Chester<\/option>/);
    assert.match(search, /<option value="fixture-college">Fictional Delta College \(\d+\)<\/option>/);
    // A filtered view without search words leads with the most active institutions.
    const filtered = await text("/discover/works?kind=publication&county=camden");
    assert.match(filtered, /<p class="insight"><span><b>Most listings<\/b> · <a href="\/discover\/works\?kind=publication&amp;county=camden&amp;institution=fixture-institute">Fictional Estuary Research Institute<\/a> <span class="n">20<\/span>/);

    const connections = await text("/discover/connections");
    assert.match(connections, /<h1>Connections<\/h1>/);
    assert.match(connections, /<dt>Cross-county publications<\/dt><dd><strong>10<\/strong><span>50\.0% of 20 with a county<\/span>/);
    assert.match(connections, /<caption class="sr-only">Publications shared between each pair of counties<\/caption>/);
    assert.match(connections, /<th scope="row"><a href="\/discover\/county\/camden">Camden<\/a><\/th>/);
    assert.match(connections, /<caption class="sr-only">Publications shared between each pair of institutions<\/caption>/);
    assert.match(connections, /Recent work across three or more counties/);
    assert.ok(connections.match(/<li class="record record-publication/g)!.length >= 1);
    assert.match(activity, /href="\/discover\/connections"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
