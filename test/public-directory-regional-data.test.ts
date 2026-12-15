import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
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
    /rel="alternate" type="application\/json" href="\/api\/directory\/regional-data\?publisher=Fixture\+agency"/);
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
