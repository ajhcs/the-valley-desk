import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { groupedInstitutions, institutionFacts, isMember, outsideNote } from "../src/ingest/public-directory-institution-facts";
import { topicDefinitions } from "../src/ingest/public-directory-topics";
import { repeatedName } from "../src/ingest/public-directory-software-names";

const summary = readFileSync("ops/research-summary.sql", "utf8");
const paper = JSON.parse(execFileSync("python3", ["ops/research-fixture.py", "--count=1"], { encoding: "utf8" }));

/** A directory with Penn's two publishers, a school of the university, and a few papers. */
function database(papers: { id: string; title?: string; type?: string; institutions: string[]; venue?: string; authors?: string[]; access?: string; year?: string }[]) {
  const sqlite = new DatabaseSync(":memory:");
  for (const source of ["ops/directory-removals.sql", "migrations/0046_research_directory.sql"]) sqlite.exec(readFileSync(source, "utf8"));
  const institution = (id: string, parent: string | null) =>
    sqlite.prepare("INSERT INTO research_institutions VALUES(?,?)").run(id, JSON.stringify({ id, name: id, parent, aliases: [], sites: [] }));
  institution("upenn", null);
  institution("perelman-school-of-medicine", "upenn");
  institution("penn-medicine", null);
  institution("hospital-of-the-university-of-pennsylvania", "penn-medicine");
  const insert = sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
  for (const p of papers) {
    const authors = (p.authors ?? ["Same Author"]).map((name) => ({ name, orcid: null, regional: true }));
    const record = {
      ...paper, id: p.id, title: p.title ?? "Research " + p.id, type: p.type ?? "article", published: (p.year ?? "2026") + "-03-01",
      institutions: p.institutions, counties: [], authors, venue: p.venue ?? "Journal of " + p.id,
      open_access: p.access ? { status: p.access, url: "https://example.org/" + p.id, license: null } : null,
    };
    insert.run(p.id, "publication", record.title, "2026-12-01", record.published, "Clinical care", p.id, "",
      JSON.stringify(record), JSON.stringify({ institution: p.institutions, county: [], topic: ["clinical-care"] }));
  }
  sqlite.exec(summary);
  return sqlite;
}

test("a health system and its university are separate publishers that list each other as partners", () => {
  const sqlite = database([
    { id: "both", institutions: ["penn-medicine", "hospital-of-the-university-of-pennsylvania", "upenn"] },
    { id: "school", institutions: ["perelman-school-of-medicine", "upenn"] },
    { id: "hospital-only", institutions: ["hospital-of-the-university-of-pennsylvania", "penn-medicine"] },
  ]);
  const partner = (institution: string, other: string) =>
    sqlite.prepare("SELECT n FROM research_summary_partners WHERE institution=? AND partner=?").get(institution, other) as { n: number } | undefined;
  assert.equal(partner("penn-medicine", "upenn")?.n, 1);
  assert.equal(partner("upenn", "penn-medicine")?.n, 1);
  // A school and its university, and a system and its own hospital, are one institution.
  assert.equal(partner("upenn", "perelman-school-of-medicine"), undefined);
  assert.equal(partner("penn-medicine", "hospital-of-the-university-of-pennsylvania"), undefined);
  const roots = new Map((sqlite.prepare("SELECT value,n FROM research_summary_publications WHERE field='root'").all() as { value: string; n: number }[]).map((r) => [r.value, r.n]));
  assert.deepEqual([roots.get("upenn"), roots.get("penn-medicine")], [2, 2]);
  assert.equal(roots.has("hospital-of-the-university-of-pennsylvania"), false);
});

test("two works with one title in one journal stay apart unless a publisher reissued the same article number", () => {
  const title = "Highlight selection of the year's developments by the editorial board";
  const sqlite = database([
    { id: "doi:10.1/series-2025-00335", title, venue: "One Journal", institutions: ["upenn"], year: "2025" },
    { id: "doi:10.1/series-2026-00505", title, venue: "One Journal", institutions: ["upenn"], year: "2026" },
    { id: "doi:10.1177/23969873251364973", title: title + ", reissued", venue: "Two Journal", institutions: ["upenn"] },
    { id: "doi:10.1093/esj/23969873251364973", title: title + ", reissued", venue: "Two Journal", institutions: ["upenn"] },
  ]);
  const works = sqlite.prepare("SELECT title,count(DISTINCT work_id) n FROM research_listings GROUP BY title ORDER BY title").all() as { n: number }[];
  assert.deepEqual(works.map((w) => w.n), [2, 1]);
});

test("an article printed in several journals counts once, but a letter and an unrelated article do not join it", () => {
  const title = "Guideline for the management of a long-titled condition in adults";
  const sqlite = database([
    { id: "doi:10.1/a", title, institutions: ["upenn"], authors: ["Lead Author", "Second Author"] },
    { id: "doi:10.2/b", title, type: "review", institutions: ["upenn"], authors: ["Lead Author"] },
    { id: "doi:10.3/c", title, institutions: ["upenn"], authors: ["Unrelated Person"] },
    { id: "doi:10.4/d", title, type: "letter", institutions: ["upenn"], authors: ["Lead Author"] },
    { id: "doi:10.5/e", title: "Short title", institutions: ["upenn"] },
  ]);
  const work = (id: string) => (sqlite.prepare("SELECT group_id FROM research_visible WHERE id=?").get(id) as { group_id: string }).group_id;
  assert.equal(work("doi:10.1/a"), work("doi:10.2/b"));
  assert.notEqual(work("doi:10.1/a"), work("doi:10.3/c"));
  assert.notEqual(work("doi:10.1/a"), work("doi:10.4/d"));
  const total = sqlite.prepare("SELECT n FROM research_summary_publications WHERE field='total'").get() as { n: number };
  assert.equal(total.n, 4);
  // Running the summary again changes nothing.
  sqlite.exec(summary);
  assert.equal((sqlite.prepare("SELECT n FROM research_summary_publications WHERE field='total'").get() as { n: number }).n, 4);
});

test("free full text is stored in its three kinds, each work once in the most open kind", () => {
  const sqlite = database([
    { id: "a", institutions: ["upenn"], access: "open" },
    { id: "b", institutions: ["upenn"], access: "accepted manuscript" },
    { id: "c", institutions: ["upenn"], access: "free to read" },
    { id: "d", institutions: ["upenn"] },
  ]);
  const parts = Object.fromEntries((sqlite.prepare("SELECT value,n FROM research_summary_publications WHERE field='open-status'").all() as { value: string; n: number }[]).map((r) => [r.value, r.n]));
  assert.deepEqual(parts, { open: 1, "accepted manuscript": 1, "free to read": 1 });
  assert.equal((sqlite.prepare("SELECT n FROM research_summary_publications WHERE field='open'").get() as { n: number }).n, 3);
  const types = sqlite.prepare("SELECT value,n FROM research_summary_facets WHERE scope_field='institution' AND scope_value='upenn' AND field='type'").all();
  assert.deepEqual(types.map((r) => ({ ...r })), [{ value: "article", n: 4 }]);
});

test("members sit under their parent in a filter, and a partial count says so", () => {
  const choices = groupedInstitutions([
    ["perelman-school-of-medicine", "Perelman School of Medicine"],
    ["upenn", "University of Pennsylvania"],
    ["chop", "Children’s Hospital of Philadelphia"],
    ["penn-medicine", "Penn Medicine"],
    ["hospital-of-the-university-of-pennsylvania", "Hospital of the University of Pennsylvania"],
  ]).map(([id]) => id);
  assert.deepEqual(choices, ["chop", "penn-medicine", "hospital-of-the-university-of-pennsylvania", "upenn", "perelman-school-of-medicine"]);
  assert.ok(isMember("perelman-school-of-medicine") && !isMember("penn-medicine"));
  assert.equal(outsideNote("rutgers"), "papers from its sites in the region");
  assert.equal(outsideNote("monell"), "");
  // Each institution in the reference has one of the kinds in the names list.
  assert.equal(institutionFacts("university-of-the-sciences")?.joined?.to, "saint-josephs-university");
  assert.equal(institutionFacts("university-of-the-sciences")?.joined?.date, "2022-06-01");
});

test("the nine topic definitions match the program that assigns them", () => {
  const source = readFileSync("scripts/publications/weekly_topics.py", "utf8");
  const block = source.slice(source.indexOf("TOPICS = {"), source.indexOf("SOURCE_TOPICS"));
  const found = [...block.matchAll(/^\s+"([^"]+)": "([^"]+)",$/gm)].map((m) => [m[1], m[2]]);
  assert.equal(found.length, 9);
  assert.deepEqual(topicDefinitions, found);
});

test("every repeated software name carries its owner, and a fork is linked to the repository it forks", () => {
  assert.equal(repeatedName("231599472")?.owner, "JDRomano2");
  assert.match(repeatedName("231599472")!.line, /^Fork of <a href="\/discover\/work\/45495679">EpistasisLab\/tpot<\/a>$/);
  assert.equal(repeatedName("130089746")?.line, "", "unrelated tools with one name show only the owner");
  assert.equal(repeatedName("1"), undefined);
});
