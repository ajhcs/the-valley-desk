import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../worker.js";
import { journalData, journalCsv, journalsRoute, journalsPath, renderJournals } from "../src/data/drawing-journals";

function directory() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of ["ops/directory-removals.sql", "migrations/0046_research_directory.sql",
    "migrations/0047_clinical_studies.sql", "migrations/0050_datasets.sql", "migrations/0052_regional_data.sql",
    "ops/research-summary.sql", "migrations/0059_research_snapshot.sql"]) sqlite.exec(readFileSync(file, "utf8"));
  const statement = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => statement(sql,a), all:async()=>({ results:sqlite.prepare(sql).all(...args) }),
  });
  const db = {prepare:statement} as any;
  for (const id of ["left","right","third","fourth","unit"]) sqlite.prepare("INSERT INTO research_institutions VALUES(?,?)")
    .run(id,JSON.stringify({id,name:id,parent:id==="unit"?"left":null}));
  const insert = sqlite.prepare("INSERT INTO research_listings VALUES(?,'publication',?,?,?,?,?,'',?,?)");
  function paper(id:string, institutions:string[], title:string, terms:string[]=[], extra:Record<string,unknown>={}) {
    const record = {id,title,authors:[{name:"First Author",regional:true}],author_count:5,topic:"Neuroscience",type:"article",
      venue:"Nature",published:"2023-02-02",institutions,terms,...extra};
    insert.run(id,title,"2023-02-01",record.published,record.topic, (extra.published_as as string)??id,JSON.stringify(record),
      JSON.stringify({institution:institutions,topic:["neuroscience"]}));
  }
  const refresh = ()=>sqlite.exec(readFileSync("ops/research-summary.sql","utf8"));
  const get = (path:string,enabled=true)=>worker.fetch(new Request("https://thevalleydesk.org"+path),{
    DIRECTORY_PUBLIC_ENABLED:"true",PUBLICATIONS_PUBLIC_ENABLED:String(enabled),VALLEY_DESK_DB:db,
  },{});
  const ask = async (query:string)=>{const data=await journalData(db,new URLSearchParams(query));assert.ok(data);return data;};
  return {db,sqlite,paper,refresh,get,ask};
}

test("journal summaries use the same work IDs, parent affiliations and removal gate on every surface",async t=>{
  const {db,sqlite,paper,refresh,get,ask}=directory(); t.after(()=>sqlite.close());
  paper("pmid:1",["unit","left"],"=1+1",["Depression"]);
  paper("pmid:2",["right"],"Preprint",[],{type:"preprint",published_as:"pmid:1"});
  paper("pmid:3",["right"],"Other",[],{topic:"Other science",venue:"nature"});
  paper("pmid:4",["left"],"Retracted",[],{retracted:true});
  paper("pmid:5",["left"],"Earlier",[],{published:"2022-01-01"});
  refresh(); refresh();
  const recent=await ask("mode=journals");
  assert.deepEqual(recent.marks.map(m=>[m.name,m.a,m.b]),[["left",1,0],["right",1,1]]);
  assert.equal(recent.total,1);
  assert.equal((await ask("include=all")).total,2);
  const both=await ask("pick=left&topic=right");
  assert.deepEqual(both.papers.map(p=>p.id),["pmid:1"]);
  assert.match(journalCsv(both,true),/"'=1\+1"/);
  assert.match(renderJournals(both).content,/publication\/pmid%3A1/);
  assert.equal((await ask("mode=shelves")).marks.length,1);
  assert.equal((await ask("mode=topics")).marks.length,2);
  assert.equal((await get(journalsPath)).status,200);
  const html = await (await get(journalsPath)).text();
  assert.match(html,/data-drawing="journals"/);
  assert.match(html,/drawing-journals.js/);
  assert.match(html,/drawing-journals.css/);
  assert.equal((await get(journalsPath,false)).status,404);
  assert.equal((await get(journalsRoute,false)).status,404);
  const csv=await get(journalsRoute+"?format=records");
  assert.match(csv.headers.get("content-type")??"",/text\/csv/);
  assert.match(await csv.text(),/pmid:1/);
  sqlite.exec("INSERT INTO publication_removals(id) VALUES('pmid:1')");
  assert.equal(await journalData(db,new URLSearchParams()),undefined);
  assert.equal((await get(journalsRoute)).status,503);
  assert.doesNotMatch(await (await get(journalsPath)).text(),/pmid:1/);
  refresh();
  assert.equal((await ask("include=all")).total,1);
  sqlite.exec("DELETE FROM research_summary_publications WHERE field='journal-index'");
  assert.equal(await journalData(db,new URLSearchParams()),undefined);
});

test("bridges need distinct headings, three-way counts require one work and subject pairs lose removed links",async t=>{
  const {sqlite,paper,refresh,ask}=directory(); t.after(()=>sqlite.close());
  paper("pmid:1",["left","third","fourth"],"Readmission and machine learning",["Fentanyl","Humans","Depression"]);
  paper("pmid:2",["right","third"],"Staffing",["Wounds","Humans","Alzheimer Disease"],{author_count:8});
  paper("pmid:3",["left","fourth"],"Staffing report",["Wounds","Fentanyl"]);
  paper("pmid:4",["left","right","fourth"],"Readmission study",["Wounds","Humans"]);
  paper("pmid:5",["left"],"Unrelated",["Wounds",...Array(11).fill("Humans"),"Fentanyl"]);
  refresh();
  const bridge=await ask("mode=between&a=pmid:1&b=pmid:2");
  assert.deepEqual(bridge.papers.map(p=>p.id),["pmid:3"]);
  assert.match(bridge.papers[0].detail!,/Fentanyl ↔ Wounds/);
  assert.equal((await ask("mode=between&a=pmid:1&b=pmid:1")).total,0);
  const books=await ask("mode=books&a=left&b=right&pick=third");
  assert.deepEqual(books.marks.map(m=>[m.key,m.a]),[["fourth",1],["third",0]]);
  assert.equal(books.total,0);
  const groups=await ask("mode=groups");
  assert.equal(groups.marks[0].a,3);
  assert.equal((await ask("mode=words")).total,1);
  const authors=await ask("mode=bylines&cut=5");
  assert.match(authors.lead,/median 8 authors/); assert.match(authors.lead,/median 5 authors/);
  assert.equal(authors.total,2);
  sqlite.exec("INSERT INTO publication_removals(id) VALUES('pmid:3')"); refresh();
  assert.deepEqual((await ask("mode=groups")).marks.map(m=>m.key),["outside"]);
});

test("parent changes invalidate the roster and cached journal counts, identical writes preserve them",async t=>{
  const {db,sqlite,paper,refresh,ask}=directory(); t.after(()=>sqlite.close());
  sqlite.exec("CREATE TABLE directory_project_revision(id INTEGER PRIMARY KEY,revision TEXT);INSERT INTO directory_project_revision VALUES(1,'test');");
  const revisionTriggers = readFileSync("migrations/0058_directory_response_revision.sql","utf8").split("-- Tombstones")[0];
  sqlite.exec(revisionTriggers);
  paper("pmid:20",["unit"],"First",["Humans","Male","Male"],{author_count:8});
  paper("pmid:21",["unit"],"Second",["Humans"],{author_count:10});
  refresh();
  const revision=()=>sqlite.prepare("SELECT response_revision FROM directory_project_revision").get()?.response_revision;
  const original=revision();
  sqlite.exec("UPDATE research_institutions SET record=record WHERE id='unit'");
  assert.equal(revision(),original);
  assert.deepEqual((await ask("")).marks.map(m=>m.name),["left"]);
  sqlite.exec("UPDATE research_institutions SET record=json_set(record,'$.parent','right') WHERE id='unit'");
  assert.notEqual(revision(),original);
  assert.equal(await journalData(db,new URLSearchParams()),undefined);
  refresh();
  assert.deepEqual((await ask("")).marks.map(m=>m.name),["right"]);
  const bylines=await ask("mode=bylines&a=Humans&b=Male&cut=5");
  assert.match(bylines.lead,/median 9 authors/);
  assert.equal(bylines.total,2);
  const bucket=await ask("mode=bylines&a=Humans&b=Male&pick=male%7C5");
  assert.equal(bucket.total,1);
  assert.deepEqual(bucket.papers.map(p=>p.id),["pmid:20"]);
  sqlite.exec("DELETE FROM research_institutions WHERE id='unit'");
  assert.equal(await journalData(db,new URLSearchParams()),undefined);
  refresh();
  sqlite.exec(`INSERT INTO research_institutions VALUES ('unit','{"name":"Unit","parent":"left"}')`);
  assert.equal(await journalData(db,new URLSearchParams()),undefined);
});

test("journal paging reuses one calculation, drops unrelated filters and rechecks the generation", async t => {
  const { db, sqlite, paper, refresh, ask } = directory();
  t.after(() => sqlite.close());
  for (let n = 0; n < 25; ++n) {
    paper("pmid:" + (100 + n), ["left","right"], "Staffing with machine learning " + n, ["Depression"]);
  }
  refresh();
  const cache = new Map<string, Response>();
  db.projections = { build: "test", directoryDb: db, store: {
    put: async (request: Request, response: Response) => { cache.set(request.url, response); },
    match: async (request: Request) => cache.get(request.url)?.clone(),
  } };
  const run = db.prepare;
  const sql: string[] = [];
  db.prepare = (query: string) => { sql.push(query); return run(query); };
  const counts = () => sql.filter(q => q.includes("GROUP BY f.value HAVING")).length;
  const first = await ask("mode=topics&topic=Neuroscience");
  assert.equal(first.total, 25);
  assert.equal(first.papers.length, 20);
  assert.equal(counts(),1);
  const next = await ask("mode=topics&topic=Neuroscience&page=2&cut=30&search=other");
  assert.equal(next.total,25);
  assert.equal(next.papers.length,5);
  assert.equal(counts(),1);
  assert.equal(new Set([...first.papers,...next.papers].map(r=>r.id)).size,25);
  const noWork = await ask("mode=topics&topic=Medical+imaging&page=1");
  assert.equal(noWork.total,0);
  assert.equal(counts(),2);
  for (const query of ["mode=journals&pick=left&topic=right", "mode=shelves", "mode=topics&pick=left",
    "mode=words", "mode=groups", "mode=bylines&pick=depression%7C5", "mode=books&a=left&b=right"]) {
    const a = await ask(query), b = await ask(query + "&page=2");
    assert.deepEqual([a.total,a.papers.length,b.total,b.papers.length],[25,20,25,5],query);
    assert.equal(new Set([...a.papers,...b.papers].map(r=>r.id)).size,25);
  }
  sqlite.exec("INSERT INTO publication_removals(id) VALUES('pmid:124')");
  assert.equal(await journalData(db, new URLSearchParams("mode=topics&topic=Neuroscience&page=2")), undefined);
  refresh();
  const corrected = await ask("mode=topics&topic=Neuroscience&page=2");
  assert.equal(corrected.total,24);
  assert.equal(corrected.papers.length,4);
  assert.ok(corrected.papers.every(r=>r.id!=="pmid:124"));
});
