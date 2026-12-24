import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { researchFeed, researchQuery, studyWithDetails } from "../src/ingest/public-directory-research";

/** Three studies listed under both Upenn and two counties; the places say which county each institution is in. */
function directory(places = true) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  for (const file of readdirSync("migrations").sort())
    if (file >= "0046" && file.endsWith(".sql") && (places || !file.startsWith("0063_"))) sqlite.exec(readFileSync("migrations/" + file, "utf8"));
  const insert = sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
  for (const id of ["NCT00000001", "NCT00000002", "NCT00000003"]) {
    const facets = { institution: ["upenn", "cooper"], county: ["philadelphia", "camden"], topic: [], label: ["verified"] };
    const record = { id, title: "Study " + id, type: "INTERVENTIONAL", status: "RECRUITING", phases: [], first_posted: "2020-01-01", last_updated: "2026-01-01",
      conditions: [], sites: [], institutions: facets.institution, counties: ["Camden", "Philadelphia"], added: "2026-11-01" };
    insert.run(id, "study", record.title, record.added, "2026-01-01", "", id, "", JSON.stringify(record), JSON.stringify(facets));
  }
  sqlite.exec("UPDATE study_visibility SET enabled=1");
  if (places) sqlite.exec(`INSERT INTO research_study_places VALUES
    ('NCT00000001','philadelphia','upenn'),('NCT00000001','camden','cooper'),
    ('NCT00000002','camden','upenn'),('NCT00000002','philadelphia','cooper')`);
  const plans: string[] = [];
  const db = {
    prepare(sql: string) {
      const all = (...args: (number | string)[]) => {
        if (/research_study_(places|details)/.test(sql)) {
          for (const step of sqlite.prepare("EXPLAIN QUERY PLAN " + sql).all(...args)) plans.push(String(step.detail));
        }
        return { results: sqlite.prepare(sql).all(...args) };
      };
      return { all: () => all(), bind: (...args: (number | string)[]) => ({ all: () => all(...args) }) };
    },
  } as never;
  return { sqlite, db, plans };
}
const ids = (found: { items: { record: { id: string } }[] }) => found.items.map((item) => item.record.id).sort();

test("an institution and county together mean a site of that institution in that county", async () => {
  const { db, plans } = directory();
  const pair = (query: string) => researchQuery(db, new URLSearchParams("kind=study&" + query), []);
  // NCT00000003 has no stored pairs, so it keeps the match on the separate facets.
  assert.deepEqual(ids(await pair("institution=upenn&county=philadelphia")), ["NCT00000001", "NCT00000003"]);
  assert.deepEqual(ids(await pair("institution=upenn&county=camden")), ["NCT00000002", "NCT00000003"]);
  assert.deepEqual(ids(await pair("institution=cooper&county=camden")), ["NCT00000001", "NCT00000003"]);
  assert.deepEqual(ids(await pair("institution=upenn&county=camden&county=philadelphia")), ["NCT00000001", "NCT00000002", "NCT00000003"]);
  assert.equal((await pair("institution=upenn&county=camden")).total, 2);
  assert.deepEqual((await researchFeed(db, new URLSearchParams("kind=study&institution=upenn&county=camden"), [])).items.map((i) => i.record.id).sort(),
    ["NCT00000002", "NCT00000003"]);
  // Every read of the new tables is a search on an index.
  assert.ok(plans.length);
  for (const step of plans) assert.doesNotMatch(step, /^SCAN (?:p|research_study_places|research_study_details)\b/, step);
  assert.ok(plans.some((step) => /SEARCH research_study_places USING (?:COVERING )?INDEX research_study_places_pair/.test(step)), plans.join("\n"));
  assert.ok(plans.some((step) => /SEARCH p USING (?:COVERING )?INDEX sqlite_autoindex_research_study_places_1|SEARCH p USING PRIMARY KEY/.test(step)), plans.join("\n"));
});

test("without the places table or rows the facet match stays", async () => {
  const { db } = directory(false);
  const found = await researchQuery(db, new URLSearchParams("kind=study&institution=upenn&county=camden"), []);
  assert.deepEqual(ids(found), ["NCT00000001", "NCT00000002", "NCT00000003"]);
  const empty = directory();
  empty.sqlite.exec("DELETE FROM research_study_places");
  assert.equal((await researchQuery(empty.db, new URLSearchParams("kind=study&institution=upenn&county=camden"), [])).total, 3);
});

test("study detail is one primary key lookup and optional", async () => {
  const { sqlite, db, plans } = directory();
  const study = { id: "NCT00000001", title: "A", sites: [] } as never;
  assert.equal((await studyWithDetails(db, study)).id, "NCT00000001");
  sqlite.prepare("INSERT INTO research_study_details VALUES(?,?)").run("NCT00000001", JSON.stringify({ id: "NCT00000001", sex: "ALL", has_results: true }));
  const found = await studyWithDetails(db, study);
  assert.equal((found as { sex: string }).sex, "ALL");
  assert.equal(found.id, "NCT00000001");
  assert.ok(plans.some((step) => /SEARCH research_study_details USING (?:INDEX|PRIMARY KEY|COVERING INDEX)/.test(step)), plans.join("\n"));
  for (const step of plans) assert.doesNotMatch(step, /^SCAN research_study_details/, step);
  // Deleting the listing deletes its detail and places.
  sqlite.exec("PRAGMA foreign_keys=ON; DELETE FROM research_listings WHERE id='NCT00000001'");
  assert.equal(sqlite.prepare("SELECT count(*) n FROM research_study_details").get()!.n, 0);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM research_study_places WHERE study_id='NCT00000001'").get()!.n, 0);
  const bare = directory(false);
  assert.equal(await studyWithDetails(bare.db, study), study);
});
