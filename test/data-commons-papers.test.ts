import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { papersDrawing } from "../src/data/drawing-papers";

/** Two institutions, eight papers of this year and the last. One is a preprint with its article, linked both ways as the loader does; one is retracted. */
test("the drawing of shared papers counts a preprint and its article once, before and after the nightly lists", async () => {
  const dir = mkdtempSync(join(tmpdir(), "papers-")), sqlite = new DatabaseSync(":memory:");
  const statement = (sql: string, args: any[] = []): any => ({ bind: (...a: any[]) => statement(sql, a), all: async () => ({ results: sqlite.prepare(sql).all(...args) }) });
  const db = { prepare: (sql: string) => statement(sql) } as any, ask = (...path: string[]) => papersDrawing(db, path) as Promise<any>;
  try {
    sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8")); for (const file of ["migrations/0046_research_directory.sql", "migrations/0047_clinical_studies.sql", "migrations/0050_datasets.sql", "migrations/0052_regional_data.sql", "ops/research-summary.sql", "migrations/0059_research_snapshot.sql"]) sqlite.exec(readFileSync(file, "utf8"));
    const first = JSON.parse(execFileSync("python3", ["ops/research-fixture.py", "--institutions"], { encoding: "utf8" })), second = { id: "aa-college", name: "Fictional Delta College", aliases: [], parent: null, kind: "university", ror: null, homepage: "https://example.org/college", outside: true, sites: [] };
    const papers = execFileSync("python3", ["ops/research-fixture.py", "--count", "8"], { encoding: "utf8", maxBuffer: 1 << 26 }).trim().split("\n").map((line, i) => ({ ...JSON.parse(line), title: `Paper number ${i} on sepsis`, type: "article", published: new Date(Date.now() - (i + 1) * 40 * 86400000).toISOString().slice(0, 10), institutions: i < 5 ? [first.id, second.id] : [first.id], retracted: i === 4, published_as: null, preprint_of: null }));
    Object.assign(papers[1], { type: "preprint", published_as: papers[0].id }); papers[0].preprint_of = papers[1].id;
    writeFileSync(join(dir, "p"), papers.map((p) => JSON.stringify(p)).join("\n") + "\n"); writeFileSync(join(dir, "i"), [first, second].map((r) => JSON.stringify(r)).join("\n") + "\n");
    sqlite.exec(execFileSync("python3", ["ops/load-research.py", "--publications", join(dir, "p"), "--institutions", join(dir, "i")], { encoding: "utf8", maxBuffer: 1 << 26 }));
    await assert.rejects(ask(), "no lists, no picture");
    sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
    const sum = (n: number[]) => n.reduce((a, b) => a + b, 0), pair = `aa-college~${first.id}`;
    const links = sqlite.prepare("SELECT count(*) n FROM research_facets WHERE field='version'").get() as { n: number }; assert.equal(links.n, 2, "the two versions are linked both ways");

    const after = await ask(); assert.equal(after.exact, true);
    assert.equal(sum(after.sizes["*"]), 6, "eight papers, one a second version and one retracted"); assert.equal(sum(after.wholes["*"]), 3); assert.equal(sum(after.pairs.map((p: number[]) => sum(p.slice(3)))), 3);
    const list = await ask("pair", pair, "0"); assert.deepEqual(list.papers.map((p: string[]) => p[0]), [0, 2, 3].map((i) => papers[i].id), "the article stands for both, newest first");
    assert.deepEqual((await ask("words", pair, "0")).words.map((w: string[]) => w[0]), list.papers.map((p: string[]) => p[0])); assert.equal(await ask("paper", papers[4].id), undefined, "a retracted paper is not shown");

    // The preprint of a retracted article goes with it, and a removed paper stays out after the next refresh.
    const refresh = () => sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
    const article = sqlite.prepare("SELECT record FROM research_listings WHERE id=?").get(papers[0].id) as { record: string };
    sqlite.prepare("UPDATE research_listings SET record=json_set(record,'$.retracted',json('true')) WHERE id=?").run(papers[0].id); refresh();
    assert.equal(sum((await ask()).sizes["*"]), 5); assert.deepEqual((await ask("pair", pair, "0")).papers.map((p: string[]) => p[0]), [papers[2].id, papers[3].id]);
    sqlite.prepare("UPDATE research_listings SET record=? WHERE id=?").run(article.record, papers[0].id);
    sqlite.prepare("INSERT INTO publication_removals(id) VALUES(?)").run(papers[2].id); refresh();
    assert.equal(await ask("paper", papers[2].id), undefined); assert.equal(sum((await ask()).sizes["*"]), 5);
    sqlite.prepare("DELETE FROM publication_removals WHERE id=?").run(papers[2].id); refresh();
    assert.equal(sum((await ask()).sizes["*"]), 6);

    // A removed study leaves the counts and the list of the pair.
    const today = new Date().toISOString().slice(0, 10), study = sqlite.prepare("INSERT INTO research_listings(id,kind,title,added,activity,topic,work_id,keywords,record,facets) VALUES(?1,'study',?2,?3,?3,'',?1,'',?4,'[]')");
    for (const id of ["NCT05000001", "NCT05000002"]) study.run(id, "Study " + id, today, JSON.stringify({ status: "RECRUITING", type: "OBSERVATIONAL", phases: null, url: "https://example.org", first_posted: today, sites: [{ facility: "Cooper University Hospital" }, { facility: "Temple University Hospital" }] }));
    sqlite.exec("UPDATE study_visibility SET enabled=1"); refresh();
    const both = "cooper-health~temple-health"; assert.equal((await ask("trials")).asked, 2); assert.equal((await ask("trials", both)).studies.length, 2);
    sqlite.exec("INSERT INTO study_removals(id) VALUES('NCT05000001')"); refresh();
    assert.equal((await ask("trials")).asked, 1); assert.deepEqual((await ask("trials", both)).studies.map((s: string[]) => s[0]), ["NCT05000002"]);

    // As the live database is until the first refresh with this file.
    sqlite.exec("DELETE FROM research_summary_publications WHERE field IN ('version','retracted','versions-kept')");
    const before = await ask(); assert.equal(before.exact, false); assert.equal(sum(before.sizes["*"]), 7, "the two versions still count once"); assert.equal((await ask("pair", pair, "0")).all, 4);
    assert.equal(await ask("pair", `${first.id}~aa-college`, "0"), undefined); assert.equal(await ask("pair", pair, "1"), undefined); assert.equal(await ask("nothing"), undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
