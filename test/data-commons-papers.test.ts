import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker from "../worker.js";
import { pairPath } from "../src/ingest/public-directory-publications";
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
    // A single author naming both, two authors naming one each, and one work split across versions.
    Object.assign(papers[2], { author_count: 1, authors: [{ ...papers[2].authors[0], institutions: [first.id, second.id] }] });
    Object.assign(papers[3], { author_count: 2, authors: [first.id, second.id].map((id, i) => ({ ...papers[3].authors[i], institutions: [id] })) });
    papers[0].institutions = [first.id]; papers[1].institutions = [second.id];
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

    const page = async (path: string) => {
      const response = await worker.fetch(new Request("https://thevalleydesk.org" + path), {
        DIRECTORY_PUBLIC_ENABLED: "true", PUBLICATIONS_PUBLIC_ENABLED: "true", VALLEY_DESK_DB: db,
      }, {});
      assert.equal(response.status, 200);
      return response.text();
    };
    const path = pairPath("institution", first.id, second.id);
    const main = await page("/discover/connections");
    assert.match(main, /January 2023 through/);
    assert.match(main, /data-drawing="papers"/);
    assert.match(main, /3 shared publications/);
    const table = await page("/discover/connections?view=table");
    assert.doesNotMatch(table, /data-drawing="papers"/);
    assert.match(table, /3 shared publications/);
    assert.ok(table.includes(path.replaceAll("&", "&amp;")));
    const detail = await page(path);
    assert.match(detail, /A co-mention does not establish collaboration/);
    assert.deepEqual([...detail.matchAll(/Paper number (\d+) on sepsis/g)].map(m => papers[Number(m[1])].id), list.papers.map((p: string[]) => p[0]));
    const allYears = await page("/discover/connections?period=all");
    assert.doesNotMatch(allYears, /data-drawing="papers"/);
    assert.ok(allYears.includes((path + "&period=all").replaceAll("&", "&amp;")));
    assert.match(await page(path + "&period=all"), /4 shared publications/);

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
    const studyFields = { status: "RECRUITING", type: "OBSERVATIONAL", phases: null, url: "https://example.org", first_posted: today };
    const named = [{ facility: "Cooper University Hospital" }, { facility: "Temple University Hospital" }];
    study.run("NCT05000001", "First study", today, JSON.stringify({
      ...studyFields, site_labels_version: 1, sites: [...named,
        { kind: "person", facility: "Private clinician", display_name: "Private display" },
        { kind: "placeholder", facility: "Private placeholder" }, { facility: "Private spelling", display_name: "Reviewed clinic" }],
    }));
    study.run("NCT05000002", "Older study", today, JSON.stringify({
      ...studyFields, sites: [...named.map(site => ({ display_name: site.facility })), { facility: "Private unversioned label" }],
    }));
    sqlite.exec("UPDATE study_visibility SET enabled=1"); refresh();
    const both = "cooper-health~temple-health";
    assert.equal((await ask("trials")).asked, 2);
    assert.deepEqual((await ask("trials", both)).studies.map((s: string[]) => s[0]), ["NCT05000001"],
      "unreviewed display names cannot establish a hospital pair");
    // A review can approve the two hospitals while withholding a third site.
    sqlite.prepare("UPDATE research_listings SET record=? WHERE id='NCT05000002'").run(JSON.stringify({
      ...studyFields, site_labels_version: 1, sites: [...named.map(site => ({ display_name: site.facility })),
        { kind: "person", facility: "Private unversioned label", display_name: "Site not named" }],
    }));
    refresh();
    assert.equal((await ask("trials", both)).studies.length, 2);
    const linked = await ask("trials", both);
    assert.doesNotMatch(JSON.stringify(linked), /Private/);
    const labels = linked.studies.map((s: any[]) => s[6].map(([name]: string[]) => name));
    assert.deepEqual(labels, [
      ["Cooper University Hospital", "Temple University Hospital", "Site not named", "Site name not published", "Reviewed clinic"],
      ["Cooper University Hospital", "Temple University Hospital", "Site not named"],
    ]);
    // A raw name below a withheld label must not create a spurious pair.
    study.run("NCT05000003", "Placeholder study", today, JSON.stringify({
      ...studyFields, site_labels_version: 1, sites: [named[0], { ...named[1], kind: "placeholder" }],
    }));
    refresh();
    assert.equal((await ask("trials", both)).studies.length, 2);
    sqlite.exec("INSERT INTO study_removals(id) VALUES('NCT05000001'),('NCT05000003')"); refresh();
    assert.equal((await ask("trials")).asked, 1); assert.deepEqual((await ask("trials", both)).studies.map((s: string[]) => s[0]), ["NCT05000002"]);

    // Neither historical records nor advance-dated publications enter the default pair.
    for (const [i, date] of [[2, "2022-12-31"], [3, "2099-01-01"]] as const) {
      sqlite.prepare("UPDATE research_listings SET activity=?,record=json_set(record,'$.published',?) WHERE id=?").run(date, date, papers[i].id);
    }
    refresh();
    assert.equal((await ask("pair", pair, "0")).all, 1);
    assert.match(await page(path), /1 shared publication/);
    assert.match(await page(path + "&period=all"), /4 shared publications/);
    for (const i of [2, 3]) sqlite.prepare("UPDATE research_listings SET activity=?,record=json_set(record,'$.published',?) WHERE id=?").run(papers[i].published, papers[i].published, papers[i].id);
    refresh();

    // As the live database is until the first refresh with this file.
    sqlite.exec("DELETE FROM research_summary_publications WHERE field IN ('version','retracted','versions-kept')");
    const before = await ask(); assert.equal(before.exact, false); assert.equal(sum(before.sizes["*"]), 7, "the two versions still count once"); assert.equal((await ask("pair", pair, "0")).all, 4);
    assert.equal(await ask("pair", `${first.id}~aa-college`, "0"), undefined); assert.equal(await ask("pair", pair, "1"), undefined); assert.equal(await ask("nothing"), undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
