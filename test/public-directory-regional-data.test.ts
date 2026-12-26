import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { callTool } from "../src/assistant/tools";
import { servePublicDirectory } from "../src/ingest/public-directory";
import { pickSimilar } from "../src/ingest/public-directory-discover";
import { bridgingListings } from "../src/ingest/public-directory-publications";
import { regionalDataRecord } from "../src/ingest/regional-data-read";
import worker from "../worker.js";

const record = { id:"regional:fixture", title:"Fixture regional health data", summary:"Public health coverage", publisher:"Fixture agency", portal:"Fixture portal", url:"https://example.org/data", topic:"public-health", counties:["camden"], granularity:null, time_span:null, update_cadence:null, access:"open", license:null, formats:null, api:null, how_to_use:{step:"Download data",url:"https://example.org/help",caveats:[],citation:"Cite the agency"}, added:"2026-01-01", checked:"2026-01-02" };

test("regional data is public only while enabled, even after a summary refresh", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  for (const m of ["0046_research_directory","0047_clinical_studies","0048_paper_repository_links","0050_datasets","0052_regional_data"]) db.exec(readFileSync(`migrations/${m}.sql`,"utf8"));
  const insert = db.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
  const pub = {id:"pmid:1",title:"Paper",type:"article",venue:null,published:"2026",added:"2026-01-01",checked:"2026-01-01",topic:"public-health",terms:[],authors:[],author_count:0,institutions:[],counties:[],label:"Verified",connection:"",source:"",url:"https://example.org",open_access:null,projects:[],published_as:null,preprint_of:null,retracted:false};
  insert.run(pub.id,"publication",pub.title,pub.added,pub.published,pub.topic,pub.id,"paper",JSON.stringify(pub),"{}");
  insert.run(record.id,"regional-data",record.title,record.added,"",record.topic,record.id,record.summary,JSON.stringify(record),JSON.stringify({county:["camden"],topic:["public-health"],access:["open"]}));
  const dataset = { id:"geo:GSE100",title:"Other research dataset",summary:"Research dataset",data_type:"other",access:"open",repository:"GEO",accessions:["GSE100"],url:"https://example.org/geo",institutions:[],counties:[],label:"Verified",connection:"Regional paper",source:"https://example.org",papers:[],topic:"public-health",released:"2026",added:"2026-01-01",checked:"2026-01-01",size:null,format:null,license:null };
  insert.run(dataset.id,"dataset",dataset.title,dataset.added,dataset.released,dataset.topic,dataset.id,dataset.summary,JSON.stringify(dataset),JSON.stringify({topic:["public-health"],access:["open"]}));
  const env = {DIRECTORY_PUBLIC_ENABLED:"true",PUBLICATIONS_PUBLIC_ENABLED:"true",VALLEY_DESK_DB:{prepare(sql:string){const all=(...args:(string|number)[])=>({results:db.prepare(sql).all(...args)});return {all:()=>all(),bind:(...args:(string|number)[])=>({all:()=>all(...args)})};}}};
  const get = (path:string) => worker.fetch(new Request("https://thevalleydesk.org"+path),env,{});
  const text = async (path:string) => (await get(path)).text();
  const path = "/discover/regional-data/"+encodeURIComponent(record.id);
  db.exec("UPDATE regional_data_visibility SET enabled=1; UPDATE dataset_visibility SET enabled=1");
  db.exec(readFileSync("ops/research-summary.sql","utf8"));
  db.prepare("INSERT INTO regional_data_checks(id,attempted,checked,review_reason) VALUES(?,?,?,?)").run(record.id,"2026-02-02","2026-02-01","private review");
  db.prepare("INSERT INTO regional_data_publications VALUES(?,?,?,?)").run(record.id,pub.id,"private source","private evidence");
  // The data commons is linked from the menu, footer, home page and dataset listings, and only where its database is bound.
  const bound = async (route:string) => (await worker.fetch(new Request("https://thevalleydesk.org"+route),{...env,VALLEY_DATA_DB:{prepare(){return {all:async()=>({results:[]}),bind:()=>({all:async()=>({results:[]})})};}}},{})).text();
  for (const route of ["/","/discover/datasets","/discover/connect","/discover/suggest","/support"]) {
    const page = await bound(route);
    assert.match(page,/<a href="\/discover\/datasets"[^>]*>Datasets<\/a><a href="\/discover\/data">Commons<\/a><a href="[^"]*"[^>]*>About<\/a>/,route);
    assert.match(page,/<a href="\/discover\/data">Data commons<\/a><a href="[^"]*#data">API and feeds<\/a>/,route);
    assert.match(page, /class="desk-compact"[\s\S]*?>Research<\/summary>[\s\S]*?>Data Commons<\/a>[\s\S]*?>More<\/summary>[\s\S]*?id="menu-theme"/, route);
    assert.equal(page.match(/data-theme-choice="system"/g)?.length, 2, route);
    assert.doesNotMatch(await text(route),/Data commons|>Commons<|href="\/discover\/data["?]/,route);
  }
  const home = await bound("/");
  assert.match(home, /placeholder="Topic or place"/);
  assert.match(home, /<section class="home-door door-dataset"[\s\S]*?href="\/discover\/datasets\?kind=regional-data">Regional data<\/a>/);
  assert.match(home, /<section class="home-commons"[\s\S]*?href="\/discover\/data\?view=explore[\s\S]*?href="\/discover\/data\?view=sites"[\s\S]*?href="\/discover\/data\?view=research"/);
  assert.match(await bound("/discover/datasets"),/<p class="entity-commons"><a href="\/discover\/data">Data Commons /);
  assert.doesNotMatch(await bound("/discover/datasets?kind=dataset"),/entity-commons/,"a filtered listing keeps its own header");
  const detail = await text(path);
  assert.match(detail,/Fixture regional health data/);
  assert.match(detail,/2026-02-01/);
  assert.match(detail,/>Paper<\/a>/);
  assert.doesNotMatch(detail,/private review|private evidence|private source/);
  const api = JSON.parse(await text("/api/directory/regional-data/"+encodeURIComponent(record.id)));
  assert.equal(api.regional_data.checked,"2026-02-01");
  assert.equal(api.regional_data.papers[0].id,pub.id);
  db.prepare("INSERT INTO publication_removals(id) VALUES(?)").run(pub.id);
  assert.doesNotMatch(await text(path),/>Paper<\/a>/);
  db.prepare("DELETE FROM publication_removals WHERE id=?").run(pub.id);
  assert.match(await text(path),/Not stated/);
  assert.match(await text("/discover/works?kind=regional-data"),/Fixture regional health data/);
  const filtered = await text("/discover/datasets?kind=regional-data");
  assert.match(filtered,/Fixture regional health data/);
  assert.doesNotMatch(filtered,/Other research dataset/);
  assert.match(filtered,/<span class="sr-only">Collection<\/span><select form="research-form" name="kind"><option value="">All collections<\/option><option value="dataset">Research datasets<\/option><option value="regional-data" selected>Regional public data<\/option>/);
  assert.doesNotMatch(filtered,/type="hidden" name="kind"/);
  assert.match(await text("/discover/datasets?kind=dataset&publisher=Fixture+agency&sort=original"),/Other research dataset/,"a filter of the other dataset type is dropped");
  assert.match(filtered,/name="publisher"[\s\S]*?<option value="Fixture agency">/);
  assert.doesNotMatch(filtered, /name="repository"|name="access"/);
  assert.match(await text("/discover/datasets"), /placeholder="Find a dataset"/);
  assert.doesNotMatch(await text("/discover/datasets"), /rel="alternate" type="application\/json"/);
  assert.doesNotMatch(await text("/discover/datasets?kind=regional-data&publisher=Other"),/Fixture regional health data/);
  const clamped = await text("/discover/datasets?kind=publication");
  assert.doesNotMatch(clamped,/>Paper<\/a>/);
  assert.match(clamped,/Other research dataset/);
  // A supported catalog entry can lead into Commons only with the binding.
  const ids = ["regional:acs-2024-commute", "regional:pa-hospitals-2025"];
  for (const id of ids) {
    const sample = { ...record, id, title: id, time_span: "2024–2025", granularity: "County" };
    insert.run(id, "regional-data", id, sample.added, "", sample.topic, id, sample.summary, JSON.stringify(sample), JSON.stringify({county:["camden"]}));
  }
  const regional = "/discover/datasets?kind=regional-data&granularity=County&time_span=2024%E2%80%932025";
  const commons = new DatabaseSync(":memory:");
  commons.exec("CREATE TABLE datasets(id TEXT PRIMARY KEY,kind TEXT,row_count INTEGER); CREATE TABLE measures(dataset_id TEXT)");
  commons.prepare("INSERT INTO datasets VALUES(?,'observations',100),(?,'places',10)").run(...ids);
  commons.prepare("INSERT INTO measures VALUES(?)").run(ids[0]);
  const withValues = async () => (await worker.fetch(new Request("https://thevalleydesk.org" + regional), {
    ...env, VALLEY_DATA_DB: { prepare(sql:string) {
      const all=(...args:string[]) => ({results:commons.prepare(sql).all(...args)});
      return { all:()=>all(), bind:(...args:string[]) => ({all:()=>all(...args)}) };
    } },
  }, {})).text();
  const listing = await withValues();
  assert.match(listing, /href="\/discover\/data\?dataset=regional%3Aacs-2024-commute">Explore values/);
  assert.match(listing, /href="\/discover\/data\?places=regional%3Apa-hospitals-2025">View sites/);
  assert.match(listing, /value="2024–2025" selected/);
  assert.doesNotMatch(listing, /Fixture regional health data/);
  assert.doesNotMatch(await text(regional), /Explore values|View sites/);
  assert.doesNotMatch(await bound(regional), /Explore values|View sites/);
  commons.exec("DELETE FROM measures; UPDATE datasets SET row_count=0");
  assert.doesNotMatch(await withValues(), /Explore values|View sites/);
  commons.close();
  db.prepare("DELETE FROM research_listings WHERE id IN (?,?)").run(...ids);
  env.PUBLICATIONS_PUBLIC_ENABLED = "false";
  assert.match(await text("/discover/datasets?publisher=Fixture+agency"),
    /rel="alternate" type="application\/json" href="\/api\/directory\/regional-data\?publisher=Fixture\+agency&amp;sort=activity"/);
  for (const route of ["/discover/works", "/api/directory/listings", "/discover/updates.xml", "/discover/datasets", "/discover/county/camden"]) {
    const result = await text(route);
    assert.match(result,/Fixture regional health data/,route);
    assert.doesNotMatch(result,/Other research dataset|>Paper<|pmid:1/,route);
  }
  assert.doesNotMatch(await text(path),/>Paper<\/a>/);
  env.PUBLICATIONS_PUBLIC_ENABLED = "true";
  db.prepare("DELETE FROM research_listings WHERE id IN (?,?)").run(pub.id,dataset.id);
  assert.match(await text("/discover/works?kind=regional-data"),/Fixture regional health data/);
  assert.match(await text("/api/directory/regional-data"),/regional:fixture/);
  env.PUBLICATIONS_PUBLIC_ENABLED = "false";
  assert.match(await text("/discover/datasets?kind=regional-data"),/Fixture regional health data/);
  assert.match(await text("/api/directory/listings"),/regional:fixture/);
  db.prepare("INSERT INTO regional_data_removals(id) VALUES(?)").run(record.id);
  assert.equal((await get(path)).status,410);
  db.prepare("DELETE FROM regional_data_removals WHERE id=?").run(record.id);
  assert.match(await text("/api/directory/listings?kind=regional-data"),/regional:fixture/);
  assert.match(await text("/sitemap.xml"),/regional-data-1/);
  assert.match(await text("/discover/methodology"),/id="regional-data"/);
  db.exec("UPDATE regional_data_visibility SET enabled=0");
  assert.equal((await get(path)).status,404);
  for (const route of ["/discover/works", "/api/directory/listings", "/sitemap.xml", "/llms.txt", "/discover/methodology", "/discover/updates.xml"]) assert.doesNotMatch(await text(route),/Fixture regional health data|regional-data-1|id="regional-data"/);
  db.close();
});

test("regional data shows and sorts by the publisher's last update", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  for (const m of ["0046_research_directory","0047_clinical_studies","0048_paper_repository_links","0050_datasets","0052_regional_data","0054_research_original_date","0055_regional_data_publisher_dates"]) db.exec(readFileSync(`migrations/${m}.sql`,"utf8"));
  const insert = db.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
  const add = (id: string, title: string) =>
    insert.run(id,"regional-data",title,record.added,"",record.topic,id,record.summary,JSON.stringify({...record,id,title}),JSON.stringify({county:["camden"],topic:["public-health"],access:["open"]}));
  // A check written before the listing loads, one after, and one listing the publisher never dates.
  db.prepare("INSERT INTO regional_data_checks(id,attempted,checked,publisher_updated) VALUES(?,?,?,?)").run("regional:older","2026-02-02","2026-02-01","2025-06-30");
  add("regional:older","Older regional data");
  add("regional:newer","Newer regional data");
  add("regional:undated","Undated regional data");
  db.prepare("INSERT INTO regional_data_checks(id,attempted,checked,publisher_updated) VALUES(?,?,?,?)").run("regional:newer","2026-02-02","2026-02-01","2026-01-15");
  const dates = () => db.prepare("SELECT id,activity,json_extract(record,'$.publisher_updated') updated FROM research_listings ORDER BY id").all().map((row) => ({ ...row }));
  assert.deepEqual(dates(), [
    { id: "regional:newer", activity: "2026-01-15", updated: "2026-01-15" },
    { id: "regional:older", activity: "2025-06-30", updated: "2025-06-30" },
    { id: "regional:undated", activity: "", updated: null },
  ]);
  // The freshness job records a newer publisher date; a reload of the reviewed record keeps it.
  db.prepare("UPDATE regional_data_checks SET attempted='2026-03-02',publisher_updated='2026-03-01' WHERE id='regional:older'").run();
  db.prepare("UPDATE research_listings SET activity='',record=? WHERE id='regional:older'").run(JSON.stringify({...record,id:"regional:older",title:"Older regional data"}));
  assert.deepEqual(dates()[1], { id: "regional:older", activity: "2026-03-01", updated: "2026-03-01" });

  db.exec("UPDATE regional_data_visibility SET enabled=1");
  const env = {DIRECTORY_PUBLIC_ENABLED:"true",PUBLICATIONS_PUBLIC_ENABLED:"true",VALLEY_DESK_DB:{prepare(sql:string){const all=(...args:(string|number)[])=>({results:db.prepare(sql).all(...args)});return {all:()=>all(),bind:(...args:(string|number)[])=>({all:()=>all(...args)})};}}};
  const text = async (path:string) => (await worker.fetch(new Request("https://thevalleydesk.org"+path),env,{})).text();
  const list = await text("/discover/datasets?kind=regional-data&sort=activity");
  assert.match(list, /<option value="activity" selected>Last updated by publisher<\/option>/);
  assert.match(list, /<title>Regional data by publisher update · The Valley Desk<\/title>/);
  const titles = [...list.matchAll(/record-title"><a [^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(titles, ["Older regional data", "Newer regional data", "Undated regional data"]);
  assert.match(list, /<span class="nowrap">Last updated <time datetime="2026-03-01">Mar 1, 2026<\/time><\/span>/);
  const page = await text("/discover/regional-data/" + encodeURIComponent("regional:older"));
  assert.match(page, /<dt>Last updated by publisher<\/dt><dd><time datetime="2026-03-01">Mar 1, 2026<\/time><\/dd>/);
  assert.match(page, /"dateModified":"2026-03-01"/);
  assert.match(await text("/discover/regional-data/" + encodeURIComponent("regional:undated")), /<dt>Last updated by publisher<\/dt><dd>Not stated by the publisher<\/dd>/);
  const api = JSON.parse(await text("/api/directory/regional-data/" + encodeURIComponent("regional:older")));
  assert.equal(api.regional_data.publisher_updated, "2026-03-01");
});

test("regional data shows its profile: dates, contents and tested queries, and sorts by first publication", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  for (const m of ["0046_research_directory","0047_clinical_studies","0048_paper_repository_links","0050_datasets","0052_regional_data","0054_research_original_date","0055_regional_data_publisher_dates","0056_regional_data_profiles"]) db.exec(readFileSync(`migrations/${m}.sql`,"utf8"));
  const insert = db.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
  const add = (id: string, title: string) =>
    insert.run(id,"regional-data",title,record.added,"",record.topic,id,record.summary,JSON.stringify({...record,id,title}),JSON.stringify({county:["camden"],topic:["public-health"],access:["open"]}));
  const profile = db.prepare(`INSERT INTO regional_data_profiles(id,attempted,checked,platform,publisher_created,publisher_updated,fields,row_count,regional_row_count,period_start,period_end,queries)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
  const fields = JSON.stringify([{ name: "year", type: "text", label: "Year" }, { name: "data_value", type: "number", label: "Data value", description: "Crude prevalence <percent>" }]);
  const queries = (base: string) => JSON.stringify({ sample: base + "?%24limit=5", queries: [base + "?%24limit=50000"], note: null, field_count: 2 });
  // One profile written before its listing loads, one after; the third dataset is a document.
  profile.run("regional:places","2026-12-01","2026-12-01","socrata","2020-09-25","2025-12-04",fields,229298,370,"2022","2023",queries("https://data.cdc.gov/resource/swc5-untb.json"));
  add("regional:places","PLACES county data");
  add("regional:vital","Vital statistics");
  add("regional:report","Injury report");
  profile.run("regional:vital","2026-12-01","2026-12-01","arcgis","2022-05-10","2026-10-01",fields,12240,12240,"2012","2025",queries("https://services.arcgis.com/x/FeatureServer/0/query"));
  profile.run("regional:report","2026-12-01","2026-12-01","document",null,"2025-11-19","[]",null,null,null,null,JSON.stringify({ sample: null, queries: ["https://www.pa.gov/report.pdf"], note: null, field_count: 0 }));
  assert.deepEqual(db.prepare("SELECT id,original FROM research_listings ORDER BY id").all().map((row) => ({ ...row })), [
    { id: "regional:places", original: "2020-09-25" },
    { id: "regional:report", original: "" },
    { id: "regional:vital", original: "2022-05-10" },
  ]);
  db.exec("UPDATE regional_data_visibility SET enabled=1");
  const env = {DIRECTORY_PUBLIC_ENABLED:"true",PUBLICATIONS_PUBLIC_ENABLED:"true",VALLEY_DESK_DB:{prepare(sql:string){const all=(...args:(string|number)[])=>({results:db.prepare(sql).all(...args)});return {all:()=>all(),bind:(...args:(string|number)[])=>({all:()=>all(...args)})};}}};
  const text = async (path:string) => (await worker.fetch(new Request("https://thevalleydesk.org"+path),env,{})).text();

  const list = await text("/discover/datasets?kind=regional-data&sort=original");
  assert.match(list, /<option value="original" selected>First published by publisher<\/option>/);
  assert.match(list, /<title>Regional data by first publication · The Valley Desk<\/title>/);
  assert.deepEqual([...list.matchAll(/record-title"><a [^>]*>([^<]+)</g)].map((m) => m[1]), ["Vital statistics", "PLACES county data", "Injury report"]);
  assert.match(list, /First published <time datetime="2022-05-10">May 10, 2022<\/time>/);

  const page = await text("/discover/regional-data/" + encodeURIComponent("regional:places"));
  assert.match(page, /<dt>First published<\/dt><dd><time datetime="2020-09-25">Sep 25, 2020<\/time><\/dd>/);
  assert.match(page, /<dt>Data covers<\/dt><dd>2022–2023<\/dd>/);
  assert.match(page, /<dt>Rows<\/dt><dd>370 in the nine-county region, of 229,298 in the full dataset<\/dd>/);
  assert.match(page, /<code>data_value<\/code><\/th><td>Data value\. Crude prevalence &lt;percent&gt;<\/td><td>number<\/td>/);
  assert.match(page, /Preview five rows from the region ↗/);
  assert.match(page, /<summary>Python<\/summary><pre><code>import pandas as pd\ndf = pd.read_json\(&quot;https:\/\/data.cdc.gov\/resource\/swc5-untb.json\?%24limit=50000&quot;\)<\/code><\/pre>/);
  assert.doesNotMatch(page, /directory added/i);
  const schema = JSON.parse(/<script id="directory-schema" type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/.exec(page)![1]);
  const dataset = (schema["@graph"] ?? [schema]).find((node: { "@type"?: string }) => node["@type"] === "Dataset") ?? schema;
  assert.equal(dataset.dateCreated, "2020-09-25");
  assert.equal(dataset.temporalCoverage, "2022/2023");
  assert.deepEqual(dataset.variableMeasured.map((v: { name: string }) => v.name), ["year", "data_value"]);

  const vital = await text("/discover/regional-data/" + encodeURIComponent("regional:vital"));
  assert.match(vital, /<dt>Rows<\/dt><dd>12,240, all in the region<\/dd>/);
  assert.match(vital, /Add &amp;resultOffset=1000/);
  assert.match(vital, /\[&quot;features&quot;\]/);
  const report = await text("/discover/regional-data/" + encodeURIComponent("regional:report"));
  assert.match(report, /This resource is a published document/);
  assert.doesNotMatch(report, /Query the regional rows/);

  const detail = JSON.parse(await text("/api/directory/regional-data/" + encodeURIComponent("regional:places")));
  assert.equal(detail.regional_data.publisher_created, "2020-09-25");
  assert.deepEqual(detail.regional_data.profile.period, { start: "2022", end: "2023" });
  assert.equal(detail.regional_data.profile.fields.length, 2);
  assert.equal(detail.regional_data.profile.sample, "https://data.cdc.gov/resource/swc5-untb.json?%24limit=5");
  const listed = JSON.parse(await text("/api/directory/regional-data?sort=original"));
  const summary = listed.regional_data.find((r: { id: string }) => r.id === "regional:places").profile;
  assert.equal(summary.field_count, 2);
  assert.equal(summary.fields, undefined);
});

const origin = "https://thevalleydesk.org";
const api = "/api/directory/regional-data/regional%3Afixture";
const reader = "/discover/regional-data/regional%3Afixture";
const importing = "D1_ERROR: Currently processing a long-running import. private-message";

function importFixture(t: test.TestContext, inject: (sql: string, db: DatabaseSync) => void | Promise<void> | string) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  for (const name of ["0046_research_directory", "0047_clinical_studies", "0048_paper_repository_links",
    "0050_datasets", "0052_regional_data", "0054_research_original_date",
    "0055_regional_data_publisher_dates", "0056_regional_data_profiles"]) {
    db.exec(readFileSync("migrations/" + name + ".sql", "utf8"));
  }
  db.exec(`UPDATE regional_data_visibility SET enabled=1;
    CREATE TABLE directory_project_revision(id INTEGER, revision TEXT, response_revision TEXT);
    INSERT INTO directory_project_revision VALUES(1,'r1','before');`);
  db.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)").run(record.id, "regional-data",
    record.title, record.added, "", record.topic, record.id, record.summary, JSON.stringify(record), "{}");

  const calls: string[] = [], matches: string[] = [], puts: string[] = [];
  const messages: unknown[] = [];
  t.mock.method(console, "log", (value: unknown) => messages.push(value));
  t.mock.method(console, "error", (...args: unknown[]) => messages.push(args));
  t.mock.method(Math, "random", () => 0.75); // Ordinary successful reads would be sampled out.
  const binding = { prepare(sql: string) {
    const all = async (...args: (number | string)[]) => {
      calls.push(sql);
      const detail = await inject(sql, db);
      if (typeof detail === "string") return { success: false, error: detail, results: [], meta: { rows_read: 0, duration: 0 } };
      return { results: db.prepare(sql).all(...args), meta: { rows_read: 1, duration: 2 } };
    };
    return { all, bind: (...args: (number | string)[]) => ({ all: () => all(...args) }) };
  } };
  const store = {
    async match(key: Request) { matches.push(key.url); return undefined; },
    async put(key: Request) { puts.push(key.url); },
  };
  const request = (path: string, init?: RequestInit, publications = true, commons = true) => servePublicDirectory(
    new Request(origin + path, init), binding, origin, "nonce", undefined, publications,
    { build: "fixture", store, commons, commonsDb: { prepare() { throw Error("Unbound test catalog"); } } });
  function check(status: number, retries: number, fault: string, failures: number) {
    const receipts = messages.filter((m): m is Record<string, unknown> =>
      !!m && typeof m === "object" && "event" in m && m.event === "directory_reads");
    assert.equal(receipts.length, 1);
    const [r] = receipts;
    assert.equal(r.status, status);
    assert.equal(r.httpFailure, status >= 500);
    assert.equal(r.importRetries, retries);
    assert.equal(r.sampleRate, 1);
    assert.equal(r.calls, calls.length);
    assert.equal(r.pendingCalls, 0);
    assert.equal(r.submitted, calls.length);
    assert.equal(r.queries, calls.length - failures);
    assert.equal(r.rows, r.queries);
    assert.equal(r.dbMs, (calls.length - failures) * 2);
    assert.equal(r.failures, failures);
    assert.deepEqual(r.faults, { [fault]: failures });
    assert.doesNotMatch(JSON.stringify(messages), /private-message|regional(%3A|:)fixture|SELECT |\/discover\//i);
    return r;
  }
  return { request, calls, check, matches, puts, messages, db, binding };
}

const lateRead = "FROM regional_data_checks";
const removal = "FROM regional_data_removals WHERE id=";

test("regional GET and HEAD each read one current snapshot, even with a warm cache", async t => {
  const { request, calls, matches, puts, db, binding } = importFixture(t, () => {});
  db.exec(`INSERT INTO regional_data_checks VALUES('regional:fixture','today','2026-12-25',NULL,'private review');
    INSERT INTO regional_data_profiles(id,attempted,checked,fields,queries,review_reason)
    VALUES('regional:fixture','today','2026-12-25','[]','{"queries":["sample"],"csv_skip":3}','private profile');`);
  for (const [id, title] of [["p1", "Zebra"], ["p2", "alpha"], ["p3", "Retracted"]]) {
    db.prepare("INSERT INTO research_listings VALUES(?,'publication',?,'2026-01-01','','health',?,'',?,'{}')")
      .run(id, title, id, JSON.stringify({ id, title, retracted: id === "p3" }));
    db.prepare("INSERT INTO regional_data_publications VALUES('regional:fixture',?,'private source','private evidence')").run(id);
  }
  const stored = db.prepare("SELECT record FROM research_visible WHERE id=?").get(record.id)!;
  const expected = await regionalDataRecord(binding, JSON.parse(String(stored.record)));
  assert.deepEqual(expected.papers.map(p => p.id), ["p2", "p1"]);
  assert.equal(expected.profile?.csv_skip, 3);
  assert.equal(expected.checked, "2026-12-25");
  assert.match(calls.find(sql => sql.includes("regional_data_publications"))!, /CROSS JOIN research_visible/);
  calls.length = 0;
  const ask = async (status: number, publications = true, method = "GET", path = api) => {
    const n = calls.length;
    const response = await request(path, { method }, publications);
    assert.equal(response.status, status);
    assert.equal(calls.length, n + 1);
    assert.match(calls[n], /CROSS JOIN research_visible/);
    assert.doesNotMatch(calls[n], /directory_project_revision|FROM public_directory_removals/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    const text = await response.text();
    assert.doesNotMatch(text, /private|Retracted/);
    if (method === "HEAD") { assert.equal(text, ""); return; }
    return JSON.parse(text);
  };
  assert.deepEqual(await ask(200), { regional_data: expected });
  assert.deepEqual(await ask(200, true, "GET", api + "/"), { regional_data: expected });
  await ask(200, true, "HEAD");
  assert.deepEqual((await ask(200, false)).regional_data.papers, []);
  db.exec("INSERT INTO publication_removals(id) VALUES('p2')");
  assert.deepEqual((await ask(200)).regional_data.papers, [{ id: "p1", title: "Zebra" }]);
  assert.equal((await ask(404, true, "GET", api + "-absent")).error, "regional_data_not_found");
  db.exec("INSERT INTO regional_data_removals(id) VALUES('regional:fixture')");
  assert.equal((await ask(410)).error, "regional_data_removed");
  await ask(410, true, "HEAD");
  db.exec("UPDATE regional_data_visibility SET enabled=0");
  assert.equal((await ask(404)).error, "not_found");
  db.exec("DELETE FROM regional_data_removals");
  await ask(404, false, "HEAD");
  db.exec("UPDATE regional_data_visibility SET enabled=1");
  assert.equal((await ask(200)).regional_data.id, record.id);
  assert.deepEqual(matches, []);
  assert.deepEqual(puts, []);
});

test("regional timings separate the live record from the optional Commons lookup", async t => {
  const { binding, request } = importFixture(t, () => {});
  assert.equal((await request(reader)).headers.get("server-timing"), null);
  const spans = async (path: string, method = "GET") => {
    const res = await servePublicDirectory(new Request(origin + path, { method }), binding, origin, "nonce", undefined, true, {
      timings: true, commons: true, commonsDb: { prepare() { throw Error("private catalog failure"); } },
    });
    assert.equal(res.status, 200);
    const header = res.headers.get("server-timing")!;
    assert.doesNotMatch(header, /private|fixture|SELECT|\/discover/);
    return header.split(", ").map(item => item.split(";")[0]);
  };
  const page = await spans(reader);
  for (const name of ["regionalRemoval", "regionalRecord", "regionalProfile", "commonsCount"]) {
    assert.equal(page.filter(item => item === name).length, 1);
  }
  assert.ok(!(await spans(reader, "HEAD")).includes("commonsCount"));
  assert.deepEqual(await spans(api), ["regionalDetail", "directory"]);
});

test("assistant fetch uses the regional snapshot and distinguishes a missing record from an interrupted read", async t => {
  let importingNow = true;
  const { binding, db, calls } = importFixture(t, sql => {
    if (importingNow && sql.includes("regional_data_visibility")) return importing;
  });
  const context = { db: binding, origin, publicationsEnabled: true };
  const fetchRecord = () => callTool("fetch", { id: record.id }, context);
  const unavailable = await fetchRecord();
  assert.equal(unavailable.isError, true);
  assert.match(unavailable.content[0].text, /temporarily unavailable/);
  assert.doesNotMatch(JSON.stringify(unavailable), /private-message|No directory record/);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(query => query.includes(removal)));
  const search = await callTool("search", { kind: " Regional-Data " }, context);
  assert.equal(search.isError, true);
  assert.match(search.content[0].text, /temporarily unavailable/);
  for (const name of ["search", "whats_new"]) {
    const missing = await callTool(name, { kind: "regional-data", ...(name === "whats_new" ? { since: "2026-01-01" } : {}) },
      { origin, publicationsEnabled: true });
    assert.match(missing.content[0].text, /temporarily unavailable/);
  }
  importingNow = false;
  const before = calls.length;
  const current = await fetchRecord();
  assert.equal(current.isError, false);
  assert.equal(calls.length, before + 1);
  db.exec("INSERT INTO regional_data_removals(id) VALUES('regional:fixture')");
  assert.match((await fetchRecord()).content[0].text, /removed/);
  db.exec("UPDATE regional_data_visibility SET enabled=0");
  assert.match((await fetchRecord()).content[0].text, /No directory record/);
});

test("pre-profile databases retain regional visibility and removal checks", async t => {
  const { request, db } = importFixture(t, () => {});
  db.exec("DROP TABLE regional_data_profiles");
  const response = await request(api);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).regional_data.profile, undefined);
  db.exec("INSERT INTO regional_data_removals(id) VALUES('regional:fixture')");
  assert.equal((await request(api)).status, 410);
  db.exec("UPDATE regional_data_visibility SET enabled=0");
  assert.equal((await request(api)).status, 404);
});

test("an overload reported inside a D1 result cannot trigger fallback reads or disclose its message", async t => {
  const { request, calls, messages } = importFixture(t, () => "D1 DB is overloaded. private-message");
  const response = await request(api);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "10");
  assert.deepEqual(await response.json(), { error: "directory_unavailable" });
  assert.equal(calls.length, 1);
  assert.doesNotMatch(JSON.stringify(messages), /private-message/);
});

for (const [path, method] of [[reader, "GET"], [api, "GET"], [api, "HEAD"]] as const) {
  test("regional import recovery repeats visibility and removal checks for " + method + " " + path, async t => {
    let attempts = 0;
    const { request, calls, matches, puts, check } = importFixture(t, (sql, db) => {
      if (!sql.includes(path === api ? removal : lateRead) || ++attempts > 1) return;
      db.exec(`UPDATE research_listings SET record=json_set(record,'$.title','After import');
        UPDATE directory_project_revision SET response_revision='after';`);
      throw Error(importing);
    });
    const response = await request(path, { method });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("retry-after"), null);
    if (path === api) assert.equal(response.headers.get("access-control-allow-origin"), "*");
    const body = await response.text();
    if (method === "HEAD") assert.equal(body, "");
    else if (path === api) assert.equal(JSON.parse(body).regional_data.title, "After import");
    else assert.match(body, /After import/);
    assert.ok(!body.includes(record.title));
    assert.equal(attempts, 2);
    for (const gate of [path === api ? "JOIN research_visible" : "FROM public_directory_removals", "FROM regional_data_visibility", removal]) {
      assert.equal(calls.filter(sql => sql.includes(gate)).length, 2, gate);
    }
    if (path === api) assert.equal(calls.length, 2);
    assert.deepEqual(matches, []);
    assert.deepEqual(puts, []);
    const result = check(200, 1, "import_running", 1);
    assert.equal(result.overloaded, false);
    if (path === api) assert.deepEqual(result.operations, {
      regionalDetail: { queries: 1, rows: 1, dbMs: 2, missing: 0 },
    });
  });
}

for (const status of [410, 404]) {
  test("an import that withdraws regional data produces a fresh " + status, async t => {
    let injected = false;
    const { request, calls, puts, check } = importFixture(t, (sql, db) => {
      if (injected || !sql.includes(removal)) return;
      injected = true;
      db.exec(status === 410 ? "INSERT INTO regional_data_removals(id) VALUES('regional:fixture')"
        : "UPDATE regional_data_visibility SET enabled=0");
      throw Error(importing);
    });
    const response = await request(api);
    assert.equal(response.status, status);
    assert.equal((await response.json()).error, status === 410 ? "regional_data_removed" : "not_found");
    assert.equal(calls.length, 2);
    assert.deepEqual(puts, []);
    check(status, 1, "import_running", 1);
  });
}

test("a persistent import fails closed after one fresh attempt", async t => {
  const { request, calls, puts, check } = importFixture(t, sql => {
    if (sql.includes(removal)) throw Error(importing);
  });
  const response = await request(api);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "directory_unavailable" });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("retry-after"), "5");
  assert.equal(calls.filter(sql => sql.includes(removal)).length, 2);
  assert.deepEqual(puts, []);
  assert.equal(check(503, 1, "import_running", 2).overloaded, false);
});

test("a cancelled regional request does not submit another read", async t => {
  const controller = new AbortController();
  const { request, calls, check } = importFixture(t, sql => {
    if (!sql.includes(removal)) return;
    controller.abort();
    throw Error(importing);
  });
  const response = await request(reader, { signal: controller.signal });
  assert.equal(response.status, 503);
  assert.ok(calls.at(-1)?.includes(removal));
  check(503, 0, "import_running", 1);
});

for (const [fault, message] of [
  ["overloaded_resources", "D1 DB is overloaded"], ["timeout", "D1 timed out"],
  ["connection", "Network connection lost"], ["missing_column", "no such column: private-message"],
] as const) {
  test("no regional retry on " + fault, async t => {
    const { request, calls, check } = importFixture(t, sql => {
      if (sql.includes(removal)) throw Error(message);
    });
    const response = await request(api);
    assert.equal(response.status, 503);
    assert.equal(calls.filter(sql => sql.includes(removal)).length, 1);
    assert.equal(response.headers.get("retry-after"), fault === "overloaded_resources" ? "10" : null);
    assert.equal(check(503, 0, fault, 1).overloaded, fault === "overloaded_resources");
  });
}

test("a failed D1 result keeps its fault class without exposing the underlying message", async t => {
  let attempts = 0;
  const { request, calls, puts, messages } = importFixture(t, sql => {
    if (sql.includes("FROM public_directory_removals") && ++attempts === 1) return importing;
  });
  const response = await request(reader);
  assert.equal(response.status, 200);
  assert.equal(attempts, 2);
  assert.deepEqual(puts, []);
  assert.equal(messages.length, 1);
  assert.doesNotMatch(JSON.stringify(messages), /private-message|regional(%3A|:)fixture|SELECT |\/discover\//i);
  assert.equal((messages[0] as Record<string, unknown>).queries, calls.length);
  assert.deepEqual((messages[0] as Record<string, unknown>).faults, { import_running: 1 });
});

test("a concurrent overload suppresses the import retry", async t => {
  const { request, calls, messages } = importFixture(t, async sql => {
    if (sql.includes(lateRead)) throw Error(importing);
    if (sql.includes("FROM regional_data_profiles")) {
      await new Promise(resolve => setTimeout(resolve, 15));
      throw Error("D1 DB is overloaded. Too many requests queued.");
    }
  });
  const response = await request(reader);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "10");
  assert.equal(calls.filter(sql => sql.includes(removal)).length, 1);
  const receipt = messages.find(m => typeof m === "object" && m && "event" in m) as Record<string, unknown>;
  assert.deepEqual(receipt.faults, { import_running: 1, overloaded_queue: 1 });
  assert.equal(receipt.importRetries, 0);
});

test("an optional profile failure alone does not repeat the request", async t => {
  const { request, calls, check } = importFixture(t, sql => {
    if (sql.includes("FROM regional_data_profiles")) throw Error(importing);
  });
  const response = await request(reader);
  assert.equal(response.status, 200);
  assert.equal(calls.filter(sql => sql.includes(removal)).length, 1);
  assert.equal(response.headers.get("retry-after"), null);
  check(200, 0, "import_running", 1);
});

for (const path of ["/discover/publication/pmid%3A1", "/discover/study/NCT00000001", "/discover/datasets",
  "/discover/works", "/api/directory/listings"]) {
  for (const method of ["GET", "HEAD"]) {
    test(method + " " + path + " advises backoff without replaying the failed removal read", async t => {
      const { request, calls, puts, check } = importFixture(t, sql => {
        if (sql.includes("FROM public_directory_removals")) throw Error(importing);
      });
      const response = await request(path, { method });
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("retry-after"), "42"); // fixture random = 0.75
      assert.equal(response.headers.get("access-control-expose-headers"), path.startsWith("/api/") ? "Retry-After" : null);
      assert.equal(response.headers.get("cache-control"), "no-store");
      if (method === "HEAD") assert.equal(await response.text(), "");
      else if (path.startsWith("/api/")) assert.deepEqual(await response.json(), { error: "directory_unavailable" });
      else {
        const html = await response.text();
        assert.match(html, /Directory temporarily unavailable/);
        assert.match(html, /The directory is busy.*about a minute/);
        assert.match(html, /href="">Try this page again<\/a>/);
        assert.doesNotMatch(html, /http-equiv="refresh"/i);
        assert.equal(response.headers.get("x-robots-tag"), "noindex");
      }
      assert.equal(calls.filter(sql => sql.includes("FROM public_directory_removals")).length, 1);
      assert.deepEqual(puts, []);
      const receipt = check(503, 0, "import_running", 1);
      assert.equal(receipt.terminalFault, "import_running");
      assert.equal(receipt.terminalStage, "removals");
    });
  }
}

test("an export can also block reads without changing the data", async t => {
  const { request } = importFixture(t, sql => {
    if (sql.includes("FROM public_directory_removals")) throw Error(importing.replace("import", "export"));
  });
  const response = await request("/discover/works?q=sleep&kind=publication");
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "42");
  const html = await response.text();
  assert.match(html, /The directory is busy/);
  assert.doesNotMatch(html, /updating|private-message/i);
});

test("an earlier import failure does not label a later removal timeout as an import", async t => {
  const { request, puts } = importFixture(t, sql => {
    if (sql.includes("FROM public_directory_removals")) throw Error("D1 timed out");
    throw Error(importing);
  });
  const response = await request("/discover/works");
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), null);
  const html = await response.text();
  assert.doesNotMatch(html, /directory is busy/);
  assert.match(html, /try again in a few minutes/);
  assert.deepEqual(puts, []);
});

test("a failure on a regional list is outside the single detail retry", async t => {
  const { request, calls, check } = importFixture(t, sql => {
    if (sql.includes("FROM public_directory_removals")) throw Error(importing);
  });
  const response = await request("/api/directory/regional-data");
  assert.equal(response.status, 503);
  assert.equal(calls.filter(sql => sql.includes("FROM public_directory_removals")).length, 1);
  check(503, 0, "import_running", 1);
});

test("a parallel read still pending at the end of the wait is counted and prevents a replay", async t => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const { request, calls, messages } = importFixture(t, sql => {
    if (sql.includes(lateRead)) throw Error(importing);
    if (sql.includes("FROM regional_data_profiles")) return held;
  });
  try {
    const response = await request(reader);
    assert.equal(response.status, 503);
    const receipt = messages.find(m => typeof m === "object" && m && "event" in m) as Record<string, unknown>;
    assert.equal(receipt.importRetries, 0);
    assert.equal(receipt.pendingCalls, 1);
    assert.equal(receipt.failures, 1);
    assert.equal(receipt.queries, calls.length - 2);
    assert.equal(calls.filter(sql => sql.includes(removal)).length, 1);
  } finally {
    release();
    await new Promise(resolve => setImmediate(resolve));
  }
});

function mismatch(db: DatabaseSync) {
  db.exec(`INSERT INTO regional_data_removals(id) VALUES('regional:removed');
    UPDATE research_listings SET record=json_set(record,'$.id','regional:removed') WHERE id='regional:fixture';`);
  db.prepare("INSERT INTO regional_data_profiles(id,attempted,checked,fields) VALUES(?,?,?,?)")
    .run("regional:removed", "today", "2026-12-24", JSON.stringify([{name: "withdrawn_field", type: "text"}]));
}

for (const path of [reader, api, "/api/directory/regional-data", "/api/directory/listings?kind=regional-data",
  "/discover/datasets?kind=regional-data", "/discover/updates.xml", "/discover/works?q=Fixture"]) {
  test("a mismatched regional id cannot load another profile or populate the cache on " + path, async t => {
    const { request, db, puts } = importFixture(t, () => {});
    const valid = await request(path, undefined, true, false);
    assert.equal(valid.status, 200);
    assert.match(await valid.text(), /Fixture regional health data/);
    if (path === reader) assert.equal(puts.length, 1);
    puts.length = 0;
    mismatch(db);
    const response = await request(path, undefined, true, false);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(await response.text(), /withdrawn_field|regional(:|%3A)removed|Fixture regional health data/);
    assert.deepEqual(puts, []);
  });
}

test("a fresh HTML read validates the new id after an import, including on HEAD", async t => {
  let changed = false;
  const { request, puts } = importFixture(t, (sql, db) => {
    if (!changed && sql.includes(lateRead)) {
      changed = true;
      mismatch(db);
      throw Error(importing);
    }
  });
  const response = await request(reader);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), null);
  assert.doesNotMatch(await response.text(), /withdrawn_field|Fixture regional health data/);
  const head = await request(reader, {method: "HEAD"});
  assert.equal(head.status, 503);
  assert.equal(await head.text(), "");
  assert.deepEqual(puts, []);
});

test("the pre-profile JSON path rejects an inconsistent regional id", async t => {
  const { request, db, puts } = importFixture(t, () => {});
  mismatch(db);
  db.exec("DROP TABLE regional_data_profiles");
  const response = await request(api);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {error: "directory_unavailable"});
  assert.deepEqual(puts, []);
});

const regionalGate = "SELECT enabled FROM regional_data_visibility WHERE id=1";
for (const status of [200, 404, 410, 503]) {
  test("the independent regional gate recovers a settled import with publications off, status " + status, async t => {
    let attempts = 0;
    const { request, puts, check, matches } = importFixture(t, (sql, db) => {
      if (sql !== regionalGate || (++attempts > 1 && status !== 503)) return;
      if (status === 404) db.exec("UPDATE regional_data_visibility SET enabled=0");
      if (status === 410) db.exec("INSERT INTO regional_data_removals(id) VALUES('regional:fixture')");
      throw Error(importing);
    });
    const response = await request(reader, undefined, false, false);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("retry-after"), status === 503 ? "5" : null);
    assert.equal((await response.text()).includes(record.title), status === 200);
    assert.equal(attempts, 2);
    assert.equal(matches.length, 1);
    assert.deepEqual(puts, []);
    check(status, 1, "import_running", status === 503 ? 2 : 1);
  });
}

for (const path of [reader, "/api/directory/regional-data", "/discover/datasets?kind=regional-data"]) {
  test("a failed regional gate result does not announce a missing record on " + path, async t => {
    const { request, calls, puts } = importFixture(t, sql => {
      if (sql === regionalGate) return "D1 DB is overloaded. private-message";
    });
    const response = await request(path, undefined, false, false);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("retry-after"), path === reader ? "10" : null);
    assert.equal(calls.filter(sql => sql === regionalGate).length, 1);
    assert.doesNotMatch(await response.text(), /private-message|Fixture regional health data/);
    assert.deepEqual(puts, []);
  });
}

test("related records also use the visible row's identity", async t => {
  const { db, binding } = importFixture(t, () => {});
  const subject = { kind: "regional-data" as const, record: { ...record, id: "regional:other", title: "Another dataset", access: "open" as const } };
  const related = () => pickSimilar(subject, [{
    kind: "regional-data", id: record.id, work_id: record.id,
    record: (db.prepare("SELECT record FROM research_visible WHERE id=?").get(record.id) as {record:string}).record,
  }], []);
  assert.equal(related().length, 1);
  assert.equal((await bridgingListings(binding, [record.id])).length, 1);
  mismatch(db);
  assert.throws(related, /Regional listing ID mismatch/);
  await assert.rejects(bridgingListings(binding, [record.id]), /Regional listing ID mismatch/);
});

test("legacy JSON can retry an import reported by the independent gate", async t => {
  let attempts = 0;
  const { request, db, puts } = importFixture(t, sql => {
    if (sql === regionalGate && ++attempts === 1) return importing;
  });
  db.exec("DROP TABLE regional_data_profiles");
  const response = await request(api, undefined, false);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).regional_data.id, record.id);
  assert.equal(attempts, 2);
  assert.deepEqual(puts, []);
});
