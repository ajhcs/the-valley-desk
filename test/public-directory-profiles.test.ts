import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import worker from "../worker.js";
import { pairPath } from "../src/ingest/public-directory-publications";
import { researchByActivity } from "../src/ingest/public-directory-research";
import { summarize } from "../src/ingest/public-directory-entity";

const fixture = (option: string) => JSON.parse(execFileSync("python3", ["ops/research-fixture.py", option], { encoding: "utf8" }));
const summary = readFileSync("ops/research-summary.sql", "utf8");
const day = (back: number) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);

function directory() {
  const sqlite = new DatabaseSync(":memory:");
  for (const source of ["ops/directory-removals.sql", "migrations/0046_research_directory.sql"])
    sqlite.exec(readFileSync(source, "utf8"));
  const db = {
    prepare(sql: string) {
      const all = async (...args: (string | number)[]) => ({ results: sqlite.prepare(sql).all(...args) });
      return { all, bind: (...args: (string | number)[]) => ({ all: () => all(...args) }) };
    },
  };
  const origin = "https://thevalleydesk.org";
  const get = (path: string, commons = true) => worker.fetch(new Request(origin + path), {
    DIRECTORY_PUBLIC_ENABLED: "true", PUBLICATIONS_PUBLIC_ENABLED: "true",
    VALLEY_DESK_DB: db, VALLEY_DATA_DB: commons ? db : undefined,
  }, {});
  const text = async (path: string, commons = true) => {
    const response = await get(path, commons);
    assert.equal(response.status, 200, path);
    return response.text();
  };
  const ref = fixture("--institutions");
  for (const [id, name, parent] of [["school", "Estuary University", null], ["hospital", "Estuary Hospital", "school"], ["college", "Delta College", null]]) {
    sqlite.prepare("INSERT INTO research_institutions VALUES(?,?)").run(id, JSON.stringify({ ...ref, id, name, parent }));
  }
  const paper = fixture("--count=1");
  const insert = sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
  function publication(id: string, group: string, back: number, institutions = ["hospital", "college"], counties = ["Camden", "Bucks"]) {
    const record = { ...paper, id, title: "Research " + id, published: day(back), added: day(1), institutions, counties };
    const facets = { institution: institutions, county: counties.map(c => c.toLowerCase()), topic: ["medical-imaging"] };
    insert.run(id, "publication", record.title, record.added, record.published, record.topic, group, "", JSON.stringify(record), JSON.stringify(facets));
  }
  return { sqlite, db, text, get, publication, insert };
}

test("county, topic and institution profiles keep their scope and expose their own evidence before search", async t => {
  const d = directory();
  t.after(() => d.sqlite.close());
  for (const schema of ["0047_clinical_studies", "0048_paper_repository_links", "0050_datasets", "0052_regional_data"])
    d.sqlite.exec(readFileSync(`migrations/${schema}.sql`, "utf8"));
  d.sqlite.exec("UPDATE regional_data_visibility SET enabled=1");
  const regional = JSON.parse(readFileSync("scripts/regional-data/seed.json", "utf8"))[0];
  d.insert.run(regional.id, "regional-data", regional.title, regional.added, "", regional.topic, regional.id, "", JSON.stringify(regional), JSON.stringify({ topic: ["public-health"] }));
  d.publication("one", "one", 1);
  d.publication("two", "two", 2);
  d.sqlite.exec(summary);
  const county = await d.text("/discover/county/camden");
  assert.match(county, /aria-label="Camden County"/i);
  assert.match(county, /view=explore&amp;county=34007&amp;chart=profile/);
  assert.match(county, /<summary>Institutions, topics and sites<\/summary>/);
  assert.ok(county.indexOf("Leading institutions") < county.indexOf('id="research-form"'));
  assert.match(county, /institution\/college\?county=camden/);
  assert.doesNotMatch(await d.text("/discover/county/camden", false), /chart=profile/);
  const institution = await d.text("/discover/institution/hospital");
  assert.match(institution, /Publication activity/);
  assert.match(institution, /naming this institution directly/);
  assert.match(institution, /kind=publication&amp;institution=hospital">2 publications/);
  assert.match(institution, /Frequent partners · shared works[\s\S]*?Delta College<\/a><span class="bar-n">2/);
  const topic = await d.text("/discover/topic/medical-imaging");
  assert.match(topic, /Who works on this/);
  assert.match(topic, /institution\/college\?topic=medical-imaging/);
  assert.match(topic, /Related local data/);
  assert.match(topic, /view=measures&amp;q=Medical%20imaging/);
  const local = await d.text("/discover/topic/public-health");
  assert.ok(local.includes('/discover/regional-data/' + encodeURIComponent(regional.id)));
  assert.match(local, /1 regional data record/);
  assert.match(await d.text("/discover/institution/hospital?kind=publication"), /data-results-back/);
  d.sqlite.exec("UPDATE regional_data_visibility SET enabled=0");
  assert.doesNotMatch(await d.text("/discover/county/camden"), /chart=profile/);
  assert.doesNotMatch(await d.text("/discover/topic/medical-imaging"), /Search the Data Commons/);
});

test("source dates and tracked updates follow the same visible seven-day window", async t => {
  const d = directory();
  t.after(() => d.sqlite.close());
  d.publication("older", "older", 7);
  d.publication("included", "included", 6);
  d.publication("version", "included", 5);
  d.sqlite.exec(summary);
  const totals = await summarize(d.db);
  assert.equal(totals.kinds.publication?.works, 2);
  const path = "/discover/new?county=camden&date_from=" + day(6) + "&date_to=" + day(0);
  const activity = await d.text(path);
  assert.match(activity, /Research included/);
  assert.doesNotMatch(activity, /Research older/);
  assert.match(activity, /Clear dates/);
  assert.match(activity, /href="\/discover\/updates.xml\?county=camden"/);
  // The date a record was added is not offered to readers; an old link shows source activity.
  assert.doesNotMatch(activity, /New listings/);
  const additions = await d.text(path + "&mode=new");
  assert.doesNotMatch(additions, /Research older/);
  assert.doesNotMatch(additions, /name="mode" value="new"/);
  assert.doesNotMatch(additions, /first listed/);
  const records = [["changed", "project", "created", day(8)], ["same", "study", "first_posted", day(2)],
    ["regional", "regional-data", "publisher_created", day(4)], ["unknown", "project", "created", "2021"]];
  for (const [id, kind, key, start] of records) {
    d.insert.run(id, kind, id, day(4), day(2), "", id, "", JSON.stringify({ id, [key]: start }), "{}");
  }
  const updates = await researchByActivity(d.db, new URLSearchParams("mode=updated"), [], day(0));
  assert.deepEqual(updates.items.map(i => i.record.id), ["changed", "regional"]);
  assert.deepEqual(updates.days, [day(2), day(2)]);
});

test("a withdrawal preserves supported pairs while county totals, topic shares and partners wait for refresh", async t => {
  const d = directory();
  t.after(() => d.sqlite.close());
  for (const file of readdirSync("migrations").sort()) {
    if (file >= "0047" && file.endsWith(".sql")) d.sqlite.exec(readFileSync("migrations/" + file, "utf8"));
  }
  for (let n = 0; n < 21; n++) d.publication("paper" + n, "paper" + n, n);
  d.publication("solo", "solo", 1, ["hospital"], ["Camden"]);
  d.sqlite.exec(summary);
  const hospital = () => d.text("/discover/institution/hospital");
  const connections = () => d.text("/discover/connections");
  assert.match(await hospital(), /Frequent partners · shared works[\s\S]*?Delta College<\/a><span class="bar-n">21/);
  assert.match(await connections(), /Topics that cross county lines[\s\S]*?95\.5%/);

  d.sqlite.exec("INSERT INTO publication_removals(id) VALUES ('paper1')");
  assert.doesNotMatch(await hospital(), /Frequent partners|Shares the most research with/);
  const withdrawn = await connections();
  assert.doesNotMatch(withdrawn, /Cross-county publications|Topics that cross county lines|95\.5%/);
  assert.match(withdrawn, /Most shared publications<\/dt><dd><strong>20<\/strong>/);
  assert.match(withdrawn, /Bucks County and Camden County · 20 shared publications/);
  assert.match(withdrawn, /Delta College and Estuary University · 20 shared publications/);
  assert.match(await d.text(pairPath("institution", "school", "college")), /20 shared publications/);

  d.sqlite.exec(summary);
  const refreshed = await connections();
  assert.match(refreshed, /Cross-county publications<\/dt><dd><strong>20<\/strong><span>95\.2% of 21 with a county/);
  assert.match(refreshed, /Topics that cross county lines[\s\S]*?95\.2%/);
  assert.match(await hospital(), /Frequent partners · shared works[\s\S]*?Delta College<\/a><span class="bar-n">20/);
});

test("a pair links to the same distinct works across versions, parent systems, pages and withdrawals", async t => {
  const d = directory();
  t.after(() => d.sqlite.close());
  for (let n = 0; n < 25; n++) d.publication("paper" + n, "paper" + n, n);
  d.publication("preprint", "paper0", 1);
  // Institutional membership spans versions. A county pair requires one record naming both.
  d.publication("alpha", "alpha", 2, ["hospital"], ["Camden"]);
  d.publication("beta", "alpha", 4, ["college"], ["Bucks"]);
  d.sqlite.exec(summary);
  const matrix = await d.text("/discover/connections?partner=school");
  assert.match(matrix, /Includes affiliated schools and hospitals/);
  assert.match(matrix, /class="matrix-panel is-county"/);
  const county = pairPath("county", "camden", "bucks"), school = pairPath("institution", "school", "college");
  assert.ok(matrix.includes(county.replaceAll("&", "&amp;")));
  assert.ok(matrix.includes(school.replaceAll("&", "&amp;")));
  assert.match(matrix, /aria-label="Bucks County and Camden County · 25 shared publications"/);
  assert.match(matrix, /<option value="school" selected>Estuary University/);
  assert.match(matrix, /Partners · shared publications[\s\S]*?Delta College<\/a><span class="bar-n">26/);
  const matches = await d.text(county);
  assert.match(matches, /25 shared publications/);
  assert.equal(matches.match(/class="record record-publication/g)?.length, 24);
  assert.doesNotMatch(matches, /Research preprint|Research alpha/);
  assert.equal((await d.text(county + "&page=2")).match(/class="record record-publication/g)?.length, 1);
  assert.match(await d.text(school), /26 shared publications/);
  assert.equal((await d.get(pairPath("county", "bucks", "unknown"))).status, 404);
  d.sqlite.exec("DROP TABLE research_summary_dataset_partners");
  assert.match(await d.text("/discover/institution/hospital"), /Frequent partners/);
  d.sqlite.exec("INSERT INTO publication_removals(id) VALUES ('alpha'),('paper1')");
  assert.doesNotMatch(await d.text("/discover/institution/hospital"), /Frequent partners|Shares the most research with/);
  assert.match(await d.text(school), /24 shared publications/);
  const after = await d.text("/discover/connections");
  assert.doesNotMatch(after, /Cross-county publications|Topics that cross county lines/);
  assert.match(after, /aria-label="Bucks County and Camden County · 24 shared publications"/);
  assert.match(after, /aria-label="Delta College and Estuary University · 24 shared publications"/);
  assert.doesNotMatch(await d.text(county), /Research paper1<\/a>/);
  d.sqlite.exec("INSERT INTO publication_removals(id) VALUES ('preprint')");
  assert.match(await d.text("/discover/connections"), /Bucks County and Camden County · 24 shared publications/,
    "the remaining visible journal version still counts");
  d.sqlite.exec("DROP TABLE research_summary_shared_publications");
  const interim = await d.text("/discover/connections?partner=school");
  assert.match(interim, /Pair counts are being refreshed/);
  assert.match(interim, /View shared publications · Bucks County and Camden County/);
  assert.ok(interim.includes(school.replaceAll("&", "&amp;")));
  assert.doesNotMatch(interim, /Closest pair|--level:|partner-rank|\d+ shared publications/);
  for (const link of [school, county]) assert.match(await d.text(link), /24 shared publications/);
  d.sqlite.exec(summary);
  assert.match(await d.text("/discover/connections"), /Bucks County and Camden County · 24 shared publications/);
});
