import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import worker from "../worker.js";
import { servePublicDirectory } from "../src/ingest/public-directory";
import { createDirectoryCatalog, type DirectoryProject } from "../src/ingest/public-directory-data";
import { activityPages, regionalRecruitment, researchByActivity, researchFeed, researchQuery } from "../src/ingest/public-directory-research";

const sizeLookup = "SELECT scope_field,scope_value,kind,n FROM research_summary_kinds";
const kindFirst = "INDEXED BY research_kind";

// The fields the datasets page reads from each data record.
const shape: Record<string, object> = {
  dataset: { summary: "Research dataset", data_type: "other", access: "open", repository: "GEO", accessions: ["GSE1"], url: "https://example.org/geo", institutions: [], label: "Verified", connection: "Regional paper", source: "https://example.org", papers: [], topic: "public-health", released: "2026-01-01", checked: "2026-01-01" },
  "regional-data": { summary: "Public health coverage", publisher: "Fixture agency", portal: "Fixture portal", url: "https://example.org/data", topic: "public-health", granularity: null, time_span: null, update_cadence: null, access: "open", license: null, formats: null, api: null, how_to_use: { step: "Download data", url: "https://example.org/help", caveats: [], citation: "Cite the agency" }, checked: "2026-01-02" },
};

/** A directory where one county holds most listings and datasets, regional data and studies are small kinds. */
function directory(beforeRecruiting = false) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  // This planner test relies on the snapshot proving the refresh includes the dataset withdrawal.
  for (const file of readdirSync("migrations").sort()) {
    if (beforeRecruiting && file.startsWith("0062_")) continue;
    if (file >= "0046" && file.endsWith(".sql")) sqlite.exec(readFileSync("migrations/" + file, "utf8"));
  }
  const insert = sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
  const add = (kind: string, i: number, facets: Record<string, string[]>) => {
    const id = `${kind}:${String(i).padStart(4, "0")}`;
    // Dates and titles repeat, so the id tiebreak in every order is exercised.
    const added = `2026-${String(1 + (i % 11)).padStart(2, "0")}-${String(1 + (i % 5)).padStart(2, "0")}`;
    const activity = i % 9 ? `20${String(10 + (i % 7)).padStart(2, "0")}-0${1 + (i % 3)}` : "";
    const title = `${["Alpha", "beta", "Gamma", "delta"][i % 4]} ${kind} ${i % 6}`;
    // Each kind's original source date, which the `original` column reads from the record.
    const original = i % 7 ? `20${String(10 + (i % 5)).padStart(2, "0")}-0${1 + (i % 4)}-1${i % 3}` : null;
    const dates = {
      publication: { published: activity, type: "article", institutions: [], label: "Verified" },
      study: { first_posted: original, last_updated: activity, type: "INTERVENTIONAL", status: "RECRUITING", institutions: [] },
      dataset: { released: original },
    }[kind] ?? {};
    insert.run(id, kind, title, added, activity, facets.topic[0], id, title, JSON.stringify({ ...shape[kind], ...dates, id, title, added, counties: facets.county }), JSON.stringify(facets));
  };
  for (let i = 0; i < 900; i++)
    add("publication", i, { county: ["philadelphia"], topic: [i % 2 ? "clinical-care" : "public-health"], institution: i ? ["upenn"] : ["tiny"] });
  for (let i = 0; i < 40; i++)
    add("dataset", i, {
      county: i % 4 ? ["philadelphia"] : ["camden"],
      topic: [i % 3 ? "clinical-care" : "public-health"],
      institution: i < 2 ? ["tiny"] : i % 2 ? ["upenn"] : [],
      access: [i % 5 ? "open" : "controlled"],
      datatype: ["other"],
      repository: [i % 2 ? "geo" : "zenodo"],
    });
  for (let i = 0; i < 6; i++)
    add("regional-data", i, { county: i % 3 ? ["philadelphia", "camden"] : ["camden"], topic: ["public-health"], access: ["open"] });
  for (let i = 0; i < 50; i++) add("study", i, { county: i % 5 ? ["philadelphia"] : ["camden"], topic: ["clinical-care"], institution: ["upenn"] });
  sqlite.exec("UPDATE study_visibility SET enabled=1; UPDATE dataset_visibility SET enabled=1; UPDATE regional_data_visibility SET enabled=1");
  sqlite.prepare("INSERT INTO dataset_removals(id) VALUES(?)").run("dataset:0001");
  sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
  const queries: string[] = [];
  // `sized: false` fails the size lookup, which leaves every listing on the facet-first form.
  const db = (sized: boolean) =>
    ({
      prepare(sql: string) {
        const all = (...args: (number | string)[]) => {
          if (!sized && sql.startsWith(sizeLookup)) throw new Error("no sizes");
          queries.push(sql);
          return { results: sqlite.prepare(sql).all(...args) };
        };
        return { all: () => all(), bind: (...args: (number | string)[]) => ({ all: () => all(...args) }) };
      },
    }) as never;
  return { sqlite, queries, db };
}

test("a small kind within a large facet is read from the kind and lists the same rows in the same order", async () => {
  const { sqlite, queries, db } = directory();
  // Exercise the live planner even when an activity-ordered pair could use stored IDs.
  sqlite.exec("DROP TABLE research_pair_pages");
  const cases: [query: string, byKind: boolean][] = [
    ["county=philadelphia&kind=dataset", true],
    ["county=philadelphia&kind=regional-data", true],
    ["county=philadelphia&kind=__datasets", true],
    ["topic=clinical-care&kind=dataset", true],
    ["institution=upenn&kind=dataset", true],
    ["county=philadelphia&topic=clinical-care&kind=dataset", true],
    ["county=philadelphia&county=camden&kind=dataset", true],
    ["county=philadelphia&access=open&kind=__datasets", true],
    ["repository=geo&kind=dataset", true],
    ["county=philadelphia&kind=dataset&date_from=2012&added_to=2026-08", true],
    ["county=philadelphia&kind=study&page=2", true],
    // The kind is larger than the facet, or there is no facet or no kind: unchanged.
    ["institution=tiny&kind=dataset", false],
    ["county=philadelphia&kind=publication", false],
    ["county=camden&kind=study", false],
    ["county=philadelphia", false],
    ["kind=dataset", false],
    ["q=alpha&county=philadelphia&kind=dataset&sort=added", false],
  ];
  for (const [query, byKind] of cases) {
    for (const sort of ["", "activity", "original", "name", "added"]) {
      for (const page of ["", "2"]) {
        const params = () => new URLSearchParams(query + (sort && !query.includes("sort=") ? "&sort=" + sort : "") + (page && !query.includes("page=") ? "&page=" + page : ""));
        const label = params().toString();
        queries.length = 0;
        const found = await researchQuery(db(true), params(), []);
        assert.equal(queries.some((sql) => sql.includes(kindFirst)), byKind, label);
        assert.deepEqual(found, await researchQuery(db(false), params(), []), label);
      }
    }
    queries.length = 0;
    const feed = await researchFeed(db(true), new URLSearchParams(query), []);
    assert.equal(queries.some((sql) => sql.includes(kindFirst)), byKind, "feed " + query);
    assert.deepEqual(feed, await researchFeed(db(false), new URLSearchParams(query), []), "feed " + query);
  }

  const philadelphia = await researchQuery(db(true), new URLSearchParams("county=philadelphia&kind=dataset"), []);
  assert.equal(philadelphia.total, 29, "30 Philadelphia datasets less the removed one");
  assert.equal(philadelphia.items.length, 24);
  assert.ok(philadelphia.items.every((item) => item.kind === "dataset" && item.record.id !== "dataset:0001"));
  const both = await researchQuery(db(true), new URLSearchParams("county=philadelphia&kind=__datasets&sort=name"), []);
  assert.deepEqual(both.counts.map((row) => [row.kind, row.n]), [["dataset", 29], ["regional-data", 4]]);

  // Without stored totals the facet form stays.
  sqlite.exec("DELETE FROM research_summary_kinds");
  queries.length = 0;
  await researchQuery(db(true), new URLSearchParams("county=philadelphia&kind=dataset"), []);
  assert.ok(!queries.some((sql) => sql.includes(kindFirst)));
  sqlite.close();
});

test("updated publications and datasets keep the empty page without issuing a query", async (t) => {
  const { sqlite, queries, db } = directory();
  t.after(() => sqlite.close());
  for (const kind of ["publication", "dataset"]) {
    const params = new URLSearchParams(`kind=${kind}&mode=updated&page=999&q=alpha&county=philadelphia`);
    assert.deepEqual(await researchByActivity(db(true), params, [], "2026-12-15"),
      { page: activityPages, items: [], days: [], next: false });
  }
  assert.deepEqual(queries, []);
});

test("activity uses the smaller collection for two broad filters and keeps date order and withdrawals", async (t) => {
  const { sqlite, queries, db } = directory();
  t.after(() => sqlite.close());
  const run = (query: string, sized = true) => researchByActivity(db(sized), new URLSearchParams(query), [], "2026-12-15");
  const filters = "county=philadelphia&topic=clinical-care";
  // Include ties, a partial last page, a future record, and a removed record.
  sqlite.exec("UPDATE research_listings SET activity='2026-10-01' WHERE kind='dataset'");
  sqlite.exec("UPDATE research_listings SET activity='2027-01-01' WHERE id='dataset:0002'");
  sqlite.exec(`INSERT INTO regional_data_checks(id,attempted,publisher_updated)
    SELECT id,'2026-11-02','2026-11-01' FROM research_listings WHERE kind='regional-data'`);
  sqlite.exec("UPDATE research_listings SET record=json_set(record,'$.publisher_created','2026-01-01') WHERE kind='regional-data'");
  const add = sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
  for (let n = 1; n <= 28; n++) {
    const id = String(1000 + n);
    add.run(id, "project", id, "2026-01-01", "2026-09-01", "clinical-care", id, "",
      JSON.stringify({ id, created: n === 1 ? "2026-09-01" : "2026-01-01", language: "R" }),
      JSON.stringify({ county: ["philadelphia"], topic: ["clinical-care"] }));
  }
  sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
  const projects = filters + "&kind=project&mode=updated&language=R&date_from=2026";
  const datasets = filters + "&kind=dataset";
  const regional = "county=philadelphia&topic=public-health&kind=regional-data&mode=updated";
  for (const query of [projects, projects + "&page=2", datasets, regional]) {
    queries.length = 0;
    const actual = await run(query);
    assert.ok(queries.some(sql => sql.includes(kindFirst)), query);
    assert.ok(actual.items.length, query);
    assert.deepEqual(actual, await run(query, false), query);
  }
  const first = await run(projects);
  assert.equal(first.next, true);
  assert.equal(first.items[0].record.id, "1002");
  assert.equal((await run(projects + "&page=2")).items.length, 3);
  assert.ok((await run(datasets)).items.every(i => !["dataset:0001", "dataset:0002"].includes(i.record.id)));

  // Summaries choose a plan only. Even before a refresh, visibility comes from research_visible.
  sqlite.exec("INSERT INTO public_directory_removals(github_id) VALUES('1002'); UPDATE regional_data_visibility SET enabled=0");
  assert.equal((await run(projects)).items[0].record.id, "1003");
  assert.deepEqual((await run(regional)).items, []);
  for (const query of [filters, filters + "&kind=study", filters + "&kind=publication", datasets + "&q=alpha",
    datasets + "&county=camden", "institution=tiny&county=philadelphia&kind=dataset"]) {
    queries.length = 0;
    const result = await run(query);
    assert.ok(!queries.some(sql => sql.includes(kindFirst)), query);
    assert.deepEqual(result, await run(query, false), query);
  }
  sqlite.exec("DELETE FROM research_summary_kinds");
  queries.length = 0;
  const fallback = await run(projects);
  assert.ok(!queries.some(sql => sql.includes(kindFirst)));
  assert.deepEqual(fallback, await run(projects, false));
});

test("datasets page filter choices are read from the two data kinds", async () => {
  const { sqlite, queries, db } = directory();
  const env = { DIRECTORY_PUBLIC_ENABLED: "true", PUBLICATIONS_PUBLIC_ENABLED: "true", VALLEY_DESK_DB: db(true) };
  const page = await (await worker.fetch(new Request("https://thevalleydesk.org/discover/datasets?county=philadelphia"), env, {})).text();
  const choices = queries.filter((sql) => sql.includes("json_extract(v.record,'$.repository')"));
  assert.equal(choices.length, 1);
  assert.match(choices[0], /FROM \(SELECT id,record FROM research_visible WHERE kind='dataset' UNION ALL SELECT id,record FROM research_visible WHERE kind='regional-data'\) v CROSS JOIN research_facets f/);
  assert.ok(queries.some((sql) => sql.includes(kindFirst)), "the county-filtered datasets listing is read by kind");
  assert.deepEqual(
    sqlite.prepare(choices[0]).all(),
    sqlite
      .prepare(
        "SELECT f.field,f.value,max(CASE f.field WHEN 'repository' THEN json_extract(v.record,'$.repository') WHEN 'datatype' THEN json_extract(v.record,'$.data_type') WHEN 'topic' THEN json_extract(v.record,'$.topic') END) name FROM research_facets f JOIN research_visible v ON v.id=f.id WHERE v.kind IN ('dataset','regional-data') AND f.field IN ('access','datatype','repository','institution','county','topic') GROUP BY f.field,f.value",
      )
      .all(),
    "same rows in the same order as the facet-first statement",
  );
  for (const option of ['<option value="camden"', '<option value="philadelphia" selected', '<option value="controlled"', '<option value="geo"'])
    assert.ok(page.includes(option), option);
  sqlite.close();
});

test("the study's recruitment status does not fill missing site evidence", () => {
  const site = {facility:"Clinic", city:"Camden", state:"NJ", county:"Camden", zip:"08103", status:null};
  assert.equal(regionalRecruitment({status:"RECRUITING", sites:[site]}), "Regional site status unavailable");
  assert.match(regionalRecruitment({status:"RECRUITING", sites:[{...site,status:"COMPLETED"}]}), /No listed Delaware Valley site marked recruiting/);
  assert.match(regionalRecruitment({status:"UNKNOWN", sites:[{...site,status:"RECRUITING"}]}), /Confirm with the study team/);
  assert.equal(regionalRecruitment({status:"COMPLETED", sites:[site]}), "");
});

test("the local recruiting index preserves reads and changes with the source study", async (t) => {
  const { sqlite, db, queries } = directory(true);
  t.after(() => sqlite.close());
  sqlite.exec(`UPDATE research_listings
    SET record=json_set(record,'$.sites',json('[{"city":"Camden","county":"Camden","status":"RECRUITING"}]'))
    WHERE kind='study' AND id<>'study:0049'`);
  const params = (extra = "") => new URLSearchParams("kind=study&local_recruiting=1" + extra);
  const query = (extra?: string) => researchQuery(db(true), params(extra), []);
  const api = async () => {
    const response = await worker.fetch(new Request("https://thevalleydesk.org/api/directory/studies?local_recruiting=1&page=2"),
      { DIRECTORY_PUBLIC_ENABLED: "true", PUBLICATIONS_PUBLIC_ENABLED: "true", VALLEY_DESK_DB: db(true) }, {});
    assert.equal(response.status, 200);
    return response.json();
  };
  const cases = ["", "&page=2", "&page=99", "&sort=original", "&sort=name", "&sort=added",
    "&date_from=2013&date_to=2025", "&status=RECRUITING", "&county=camden&site=Camden", "&q=Alpha"];
  const snapshot = () => Promise.all([
    ...cases.map(query), api(),
    researchFeed(db(true), params("&page=2"), []),
    researchByActivity(db(true), params(), [], "2026-12-20"),
  ]);
  const before = await snapshot();
  assert.equal((await query()).total, 49);
  sqlite.exec(readFileSync("migrations/0062_study_recruiting.sql", "utf8"));
  queries.length = 0;
  assert.deepEqual(await snapshot(), before);
  assert.ok(queries.some(sql => sql.includes("ORDER BY recruiting_activity DESC,id")));
  assert.ok(queries.some(sql => sql.includes("count(*) n") && sql.includes("research_study_recruiting")));
  assert.deepEqual(await api(), before[cases.length]);

  sqlite.exec("UPDATE research_listings SET activity='2026-09-30' WHERE id='study:0000'");
  assert.equal((await query()).items[0].record.id, "study:0000");
  sqlite.exec("INSERT INTO study_removals(id) VALUES('study:0000')");
  assert.equal((await query()).total, 48);
  sqlite.exec("UPDATE study_visibility SET enabled=0");
  assert.equal((await query()).total, 0);
  sqlite.exec("UPDATE study_visibility SET enabled=1; DELETE FROM study_removals");
  sqlite.exec("UPDATE research_listings SET record=json_set(record,'$.sites[0].status','COMPLETED') WHERE id='study:0000'");
  assert.equal((await query()).total, 48);
  sqlite.exec(`INSERT INTO research_listings
    SELECT 'study:new',kind,title,added,activity,topic,work_id,keywords,json_set(record,'$.id','study:new'),facets
    FROM research_listings WHERE id='study:0001'`);
  assert.equal((await query()).total, 49);
  sqlite.exec("UPDATE research_listings SET kind='project' WHERE id='study:new'");
  assert.equal((await query()).total, 48);
  sqlite.exec("UPDATE research_listings SET kind='study',id='study:changed' WHERE id='study:new'");
  assert.equal((await query()).total, 49);
  sqlite.exec("UPDATE research_listings SET id='study:renamed' WHERE id='study:changed'");
  assert.equal((await query()).total, 49);
  assert.deepEqual(sqlite.prepare("SELECT id FROM research_study_recruiting WHERE id IN ('study:changed','study:renamed')").all()
    .map(row => row.id), ["study:renamed"]);
  sqlite.exec("DELETE FROM research_listings WHERE id='study:renamed'");
  assert.equal((await query()).total, 48);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM research_study_recruiting").get()!.n, 48);
});

test("registry status and local site filters agree across text search, county, feed and order", async () => {
  const { sqlite, db } = directory();
  try {
    const env = { DIRECTORY_PUBLIC_ENABLED: "true", PUBLICATIONS_PUBLIC_ENABLED: "true", VALLEY_DESK_DB: db(true) };
    const read = async (query: string) => (await worker.fetch(new Request("https://thevalleydesk.org/discover/works?" + query), env, {})).text();
    sqlite.exec(`UPDATE research_listings SET record=json_set(record,'$.site_labels_version',1,'$.sites',json('[
      {"facility":"Bay Research Center","display_name":"Bay Research Center","city":"Camden","county":"Camden","zip":"08103","status":"NOT_YET_RECRUITING"},
      {"facility":"River Hospital","display_name":"River Hospital","city":"Philadelphia","county":"Philadelphia","zip":"19104","status":"RECRUITING"}
    ]')) WHERE id='study:0000'`);
    const selection = "kind=study&county=camden&status=RECRUITING&site=Bay";
    const recruiting = "kind=study&local_recruiting=1";
    for (const suffix of ["", "&q=Alpha", "&sort=original", "&q=Alpha&sort=name"]) {
      for (const term of ["county=camden", "site=Bay", "county=camden&site=River"]) {
        assert.equal((await researchQuery(db(true), new URLSearchParams(recruiting + "&" + term + suffix), [])).total, 0);
      }
      assert.equal((await researchQuery(db(true), new URLSearchParams(recruiting + "&site=19104" + suffix), [])).total, 1);
    }
    const near = await read(recruiting + "&site=River");
    assert.match(near, /value="1" selected>Recruiting near me/);
    assert.match(near, /Recruiting site<\/strong> · River Hospital/);
    assert.match(near, /updates\.xml\?kind=study&amp;local_recruiting=1/);
    assert.doesNotMatch(await read(recruiting + "&county=camden"), /Alpha study 0/);
    const camden = new URLSearchParams(recruiting + "&county=camden&site=08103");
    sqlite.exec("UPDATE research_listings SET record=json_remove(record,'$.sites[0].status') WHERE id='study:0000'");
    assert.equal((await researchQuery(db(true), camden, [])).total, 0);
    const updateSite = sqlite.prepare("UPDATE research_listings SET record=json_set(record,'$.sites[0].status',?) WHERE id='study:0000'");
    updateSite.run("RECRUITING");
    assert.equal((await researchQuery(db(true), camden, [])).total, 1);
    updateSite.run("NOT_YET_RECRUITING");
    assert.equal((await researchQuery(db(true), camden, [])).total, 0);
    for (const suffix of ["", "&q=Alpha", "&sort=original", "&q=Alpha&sort=name"]) {
      const selected = await researchQuery(db(true), new URLSearchParams(selection + suffix), []);
      assert.deepEqual(selected.items.map((i) => i.record.id), ["study:0000"]);
    }
    assert.equal((await researchQuery(db(true), new URLSearchParams("kind=study&status=COMPLETED"), [])).total, 0);
    assert.equal((await researchQuery(db(true), new URLSearchParams("kind=study&site=River"), [])).total, 1);
    assert.equal((await researchQuery(db(true), new URLSearchParams("kind=study&site=River&county=camden"), [])).total, 0);
    assert.equal((await researchQuery(db(true), new URLSearchParams("kind=study&site=River&county=camden&county=philadelphia"), [])).total, 1);
    const page = await read(selection + "&q=Alpha");
    const combined = selection + "&q=Alpha&institution=upenn&topic=clinical-care";
    assert.match(await read(combined), /Alpha study 0/);
    const otherCounty = await read(combined.replace("site=Bay", "site=River"));
    assert.match(otherCounty, /<option value="RECRUITING" selected>Recruiting/);
    assert.doesNotMatch(otherCounty, /Alpha study 0/);
    assert.match(page, /<option value="RECRUITING" selected>Recruiting/);
    assert.match(page, /Registry status <strong>Recruiting<\/strong>/);
    assert.match(page, /1 of 2 Delaware Valley sites marked recruiting/);
    assert.match(page, /Registry status covers the whole study\. Recruitment can vary by site\./);
    assert.doesNotMatch(page, /different site in the same study/);
    const institution = "kind=study&institution=upenn";
    const fromSchool = await read(institution);
    assert.match(fromSchool, /<h1[^>]*>Clinical studies listing /);
    assert.doesNotMatch(fromSchool, /different site in the same study/);
    for (const location of ["site=Bay", "county=camden"]) {
      const withLocation = await read(institution + "&" + location);
      assert.match(withLocation, /The location may match a different site in the same study\./);
      if (location.startsWith("county")) assert.match(withLocation, /and a site in Camden County/);
      assert.match(withLocation, /Alpha study 0/);
    }
    assert.match(page, /Remove Studies filter/);
    assert.match(page, /href="\/discover\/works\?q=Alpha">Search all research/);
    assert.doesNotMatch(page, /Software filters|software-filters/);
    assert.match(page, /updates.xml\?kind=study&amp;county=camden&amp;status=RECRUITING&amp;site=Bay/);
    const empty = await read("q=zzzznotfound+Camden");
    assert.match(empty, /href="#directory-search">Edit search/);
    assert.match(empty, /href="\/discover\/county\/camden" target="_blank"/);
    assert.match(empty, /q=diabetes/);
    assert.match(empty, /q=asthma/);
    assert.doesNotMatch(empty, /Clear filters/);
  } finally {
    sqlite.close();
  }
});

test("a publication year stays visible and travels with the research form until removed", async (t) => {
  const { sqlite, db } = directory();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO research_institutions VALUES(?,?)").run("upenn", JSON.stringify({
    id: "upenn", name: "University of Pennsylvania", aliases: [], sites: [],
  }));
  const env = { DIRECTORY_PUBLIC_ENABLED: "true", PUBLICATIONS_PUBLIC_ENABLED: "true", VALLEY_DESK_DB: db(true) };
  const read = async (query: string) => (await worker.fetch(new Request("https://thevalleydesk.org/discover/works?" + query), env, {})).text();
  const query = "kind=publication&date_from=2015&date_to=2015";
  const page = await read(query);
  assert.match(page, /<a class="filter-chip" [^>]*href="\/discover\/works\?kind=publication">Publication date · 2015 /);
  const form = /<form id="research-form"[^>]*>([\s\S]*?)<\/form>/.exec(page)![1];
  const submission = new URLSearchParams({ kind: "publication", institution: "upenn", sort: "name" });
  for (const input of form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) submission.append(input[1], input[2]);
  for (const bound of ["date_from", "date_to"]) assert.deepEqual(submission.getAll(bound), ["2015"]);
  const narrowed = await read(submission + "&page=2");
  assert.match(narrowed, /href="\/discover\/works\?kind=publication&amp;institution=upenn&amp;sort=name">Publication date · 2015 /);
  assert.match(narrowed, /value="upenn" selected/);
  assert.match(narrowed, /<time datetime="2015-/);
  assert.doesNotMatch(narrowed, /<time datetime="201[0-46]-/);
  const partial = await read("kind=publication&q=Alpha&date_from=2012-03&date_to=2014&added_to=2026-08");
  assert.match(partial, /Publication date · Mar 2012 – 2014/);
  assert.match(partial, /Added to directory · through Aug 2026/);
  assert.match(partial, /href="\/discover\/works\?kind=publication&amp;q=Alpha&amp;added_to=2026-08">Publication date/);
  assert.match(partial, /href="\/discover\/works\?kind=publication&amp;q=Alpha&amp;date_from=2012-03&amp;date_to=2014">Added to directory/);
});

test("software controls and Cards or Compact links preserve project scope, filters, sort and page", async () => {
  const { sqlite, db } = directory();
  try {
    const projects = Array.from({ length: 34 }, (_, i): DirectoryProject => ({
      id: String(i + 1000), code: `https://github.com/${i === 2 ? "Fixture.A" : "fixture"}/tool${i}`, name: "Fixture tool " + i, purpose: "Testing",
      topic: "Public health", label: "Verified", institution: "Test College", language: i ? "C++" : "C",
      ...(i === 1 ? { owner: { login: "fixture-a" }, paper: "https://example.org/paper" } : i === 2 ? { papers: [{ title: "A paper" }] } : {}),
      license: i ? "MIT" : "Apache", pushed: "2026-01-20", created: "2026-01-01",
    }));
    const insert = sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
    sqlite.prepare("INSERT INTO research_institutions VALUES(?,?)").run("test-college", JSON.stringify({
      id: "test-college", name: "Test College of Medicine", aliases: ["Test College"], sites: [],
    }));
    for (const project of projects) {
      insert.run(project.id, "project", project.name, "2026-01-20", project.pushed!, project.topic, project.id,
        project.name, JSON.stringify(project), JSON.stringify({ institution: ["test-college"], county: ["philadelphia"] }));
    }
    sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
    const catalog = createDirectoryCatalog(projects);
    const origin = "https://thevalleydesk.org";
    const read = async (path: string, fragment = false) => {
      const request = new Request(origin + path, fragment ? { headers: { "X-Valley-Desk-Fragment": "results" } } : {});
      return (await servePublicDirectory(request, db(true), origin, undefined, catalog, true)).text();
    };
    const inline = await read("/discover/works?kind=project&q=Fixture&language=C%2B%2B&license=MIT&date_from=2026-01-15&sort=original");
    // Every software filter sits in the one row, with nothing behind a second disclosure.
    const row = inline.match(/<details class="filter-row software-filters"[\s\S]*?<\/details>/)![0];
    for (const name of ["institution", "topic", "county", "language", "license", "owner", "paper", "date_from"]) assert.match(row, new RegExp(`name="${name}"`));
    assert.equal(inline.match(/software-filters/g)?.length, 1);
    assert.match(inline, /value="C\+\+" selected/);
    assert.match(inline, /value="original" selected>Created on GitHub/);
    assert.match(inline, /<b>33<\/b><\/span> software projects/);
    assert.equal(inline.match(/name="date_from"/g)?.length, 1);
    const year = await read("/discover/works?kind=project&date_from=2026&date_to=2026&q=Fixture");
    assert.match(year, /Last pushed to GitHub · 2026/);
    assert.equal(year.match(/name="date_from"/g)?.length, 1);
    assert.match(year, /type="hidden" name="date_from" value="2026"/);
    assert.match(year, /type="hidden" name="date_to" value="2026"/);
    const byYear = /class="filter-more" href="([^"]+)"/.exec(year)![1].replaceAll("&amp;", "&");
    assert.equal(byYear, "/discover/works?tools=project&q=Fixture&year=2026&sort=relevance");
    assert.match(await read(byYear), /name="year" value="2026" checked/);
    const month = await read("/discover/works?kind=project&date_from=2026-01&date_to=2026-01");
    assert.match(month, /since=2026-01-01&amp;sort=updated">More software filters \(without end date\)/);
    assert.match(await read("/discover/works?kind=project&owner=FIXTURE-A"), /<b>1<\/b><\/span> software project</);
    assert.match(await read("/discover/works?kind=project&paper=1"), /<b>2<\/b><\/span> software projects</);
    const account = "kind=project&owner=fixture.a&paper=1";
    for (const suffix of ["", "&q=Fixture", "&county=philadelphia", "&county=philadelphia&q=Fixture&sort=name"]) {
      const selected = await researchQuery(db(true), new URLSearchParams(account + suffix), []);
      assert.deepEqual(selected.items.map((item) => item.record.id), ["1002"], suffix);
      assert.deepEqual(selected, await researchQuery(db(false), new URLSearchParams(account + suffix), []));
    }
    assert.equal((await researchQuery(db(true), new URLSearchParams("kind=project&owner=fixture"), [])).total, 32, "an explicit login takes priority");
    const linked = await read("/discover/works?" + account + "&q=Fixture&institution=test-college&language=c%2B%2B&license=mit&date_from=2026-01-15&sort=original");
    for (const value of ["Fixture.A", "C++", "MIT", "1"]) assert.ok(linked.includes(`value="${value}" selected`), value);
    const advanced = /class="filter-more" href="([^"]+)"/.exec(linked)![1].replaceAll("&amp;", "&");
    assert.equal(advanced, "/discover/works?tools=project&institution=Test+College&q=Fixture&language=c%2B%2B&license=mit&owner=fixture.a&paper=1&since=2026-01-15&sort=created");
    const restored = await read(advanced);
    assert.match(restored, /Fixture tool 2/);
    assert.doesNotMatch(restored, /Fixture tool 1</);
    const api = JSON.parse(await read("/api/directory/listings?" + account));
    assert.deepEqual(api.listings.map((item: { record: DirectoryProject }) => item.record.id), ["1002"]);
    const projectsOnly = await read("/discover/works?tools=project");
    assert.match(projectsOnly, /href="\/discover\/works\?tools=project&amp;view=compact"/);
    const filter = "tools=project&institution=Test+College&language=C%2B%2B&sort=name";
    const cards = await read("/discover/works?" + filter + "&page=2");
    const target = /href="([^"]+)" data-directory-link data-view-link="compact"/.exec(cards)?.[1].replaceAll("&amp;", "&");
    assert.equal(target, "/discover/works?" + filter + "&view=compact&page=2");
    const compact = await read(target!, true);
    const ids = (markup: string) => [...markup.matchAll(/class="record-title"><a href="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(ids(cards).length > 0);
    assert.deepEqual(ids(cards), ids(compact));
    for (const markup of [cards, compact]) {
      assert.match(markup, /<input type="hidden" name="tools" value="project">/);
      assert.match(markup, /name="language" value="C\+\+" checked/);
      assert.match(markup, /name="institution" value="Test College" checked/);
      assert.match(markup, /value="name" selected>Name A–Z/);
      assert.match(markup, /33 projects/);
    }
  } finally {
    sqlite.close();
  }
});

test("listings order by source dates: the latest by default, the original on request, never the date added", async () => {
  const { sqlite, db } = directory();
  const dates = (items: { record: Record<string, unknown> }[], field: string) => items.map((item) => String(item.record[field] ?? ""));
  const descending = (values: string[]) => values.every((value, i) => !i || values[i - 1] >= value);
  const latest = await researchQuery(db(true), new URLSearchParams("kind=study"), []);
  assert.ok(descending(dates(latest.items, "last_updated")), "registry update, newest first");
  const original = await researchQuery(db(true), new URLSearchParams("kind=study&sort=original"), []);
  assert.ok(descending(dates(original.items, "first_posted")), "first posting, newest first");
  assert.notDeepEqual(dates(original.items, "first_posted"), dates(latest.items, "first_posted"));
  const datasets = await researchQuery(db(true), new URLSearchParams("kind=dataset&sort=original"), []);
  assert.ok(descending(dates(datasets.items, "released")), "release, newest first");
  // A record with no original date sorts after every dated one.
  assert.equal(sqlite.prepare("SELECT original FROM research_listings WHERE id='study:0000'").get()?.original, "");

  const env = { DIRECTORY_PUBLIC_ENABLED: "true", PUBLICATIONS_PUBLIC_ENABLED: "true", VALLEY_DESK_DB: db(true) };
  const read = async (path: string) => (await worker.fetch(new Request("https://thevalleydesk.org" + path), env, {})).text();
  const order = (page: string) => /<select form="research-form" name="sort">([\s\S]*?)<\/select>/.exec(page)?.[1] ?? "";
  const mixed = order(await read("/discover/works?county=philadelphia"));
  assert.match(mixed, /^<option value="activity">Published or updated<\/option><option value="original">First published or created<\/option><option value="name">Title A–Z<\/option>$/);
  assert.doesNotMatch(mixed, /added/i);
  assert.match(order(await read("/discover/works?kind=study")), /Registry updated<\/option><option value="original">First posted</);
  assert.match(order(await read("/discover/works?kind=project")), /Last pushed to GitHub<\/option><option value="original">Created on GitHub</);
  assert.match(order(await read("/discover/works?kind=publication")), /^<option value="activity">Publication date<\/option><option value="name">/);
  // An old link ordered by date added reads by the latest source date.
  assert.equal(order(await read("/discover/works?kind=study&sort=added")), order(await read("/discover/works?kind=study")));
  const studyCards = await read("/discover/works?kind=study&sort=original");
  assert.match(studyCards, /<title>Clinical studies by first posting · The Valley Desk<\/title>/);
  assert.match(studyCards, /<option value="original" selected>First posted<\/option>/);
  assert.match(studyCards, /First posted <time datetime="20[0-9-]+">[^<]+<\/time><\/span><span class="meta-sep" aria-hidden="true"> · <\/span><span class="nowrap">Updated <time/);
  sqlite.close();
});

test("updates collect a publication-heavy institution's few studies instead of walking the date index", async (t) => {
  const { sqlite, queries, db } = directory();
  t.after(() => sqlite.close());
  // Upenn keeps 899 publications but only three studies, each updated after its first posting.
  sqlite.exec(`DELETE FROM research_facets WHERE field='institution' AND value='upenn' AND id LIKE 'study:%' AND id NOT IN ('study:0001','study:0002','study:0003')`);
  sqlite.exec(`UPDATE research_listings SET activity='2026-10-0'||substr(id,-1) WHERE id IN ('study:0001','study:0002','study:0003')`);
  sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
  const walk = "EXISTS(SELECT 1 FROM research_facets f";
  const run = (query: string, sized = true) => researchByActivity(db(sized), new URLSearchParams(query), [], "2026-12-15");
  queries.length = 0;
  const updates = await run("institution=upenn&mode=updated");
  assert.ok(!queries.some((sql) => sql.includes(walk)), "few possible updates are collected");
  assert.deepEqual(updates.items.map((item) => item.record.id), ["study:0003", "study:0002", "study:0001"]);
  assert.deepEqual(updates, await run("institution=upenn&mode=updated", false));
  // The latest listings of the same institution are plentiful and still follow the date index.
  queries.length = 0;
  const latest = await run("institution=upenn");
  assert.ok(queries.some((sql) => sql.includes(walk)), "a large institution's latest listings walk the index");
  assert.deepEqual(latest, await run("institution=upenn", false));
});
