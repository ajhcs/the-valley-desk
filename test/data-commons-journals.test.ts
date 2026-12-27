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

test("journal pairs remain selectable without advertising empty results as links", async t => {
  const { sqlite, paper, refresh, ask, get } = directory();
  t.after(() => sqlite.close());
  paper("p1", ["left","unit","right"], "Joint subject");
  paper("p2", ["third"], "No overlap");
  paper("p3", ["left","fourth"], "Other subject", [], { topic: "Other science" });
  for (let i=0; i<21; i++) paper("other"+i, ["left"], "Only left "+i);
  refresh();
  const record = await ask("pick=left");
  const page = renderJournals(record).content;
  assert.match(page, /<form action="\/discover\/journals#journal-evidence" method="get">/);
  assert.match(page, /<input type="hidden" name="pick" value="left">/);
  assert.match(page, /<select name="topic" required>/);
  assert.match(page, /<option value="third">/);
  assert.doesNotMatch(page, /<a [^>]+href="[^"]*topic=third/);
  assert.equal((await ask("pick=left&topic=third")).total, 0);
  assert.equal((await ask("pick=left&topic=right")).total, 1);
  assert.equal((await ask("pick=left&topic=fourth")).total, 0);
  assert.equal((await ask("pick=left&topic=fourth&include=all")).total, 1);
  const back = renderJournals(await ask("pick=left&page=2")).content;
  assert.doesNotMatch(back, /<a href="\/discover\/journals\?[^"]*page=1#/);
  assert.doesNotMatch(page, /(?:pick|topic)=(?:&amp;|#|")/);
  const old = await get(journalsPath+"?mode=journals&pick=left&topic=third&page=1");
  assert.equal(old.status, 200);
  assert.match(await old.text(), /0 papers · left and third/);
  assert.match(page, /<a class="joint" href="[^"]*topic=right#journal-evidence">1 paper with left<\/a>/);
  assert.match(page, /<span class="joint">0 papers with left<\/span>/);
  for (const include of ["health", "all"]) {
    const report = await ask("pick=left&include="+include);
    for (const mark of report.marks) {
      if (mark.key==="left") assert.equal(mark.sharedPapers, undefined);
      else assert.equal(mark.sharedPapers, (await ask("pick=left&include="+include+"&topic="+mark.key)).total);
    }
  }
  assert.ok((await ask("pick=missing")).marks.every(m => m.sharedPapers===undefined));
  sqlite.exec("INSERT INTO publication_removals(id) VALUES('p1')");
  assert.equal((await get(journalsRoute+"?pick=left")).status, 503);
  refresh();
  assert.equal((await ask("pick=left&topic=right")).marks.some(m => m.key==="right"), false);
});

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

test("heading pages stay exact across withdrawals, corrections and an older summary writer", async t => {
  const { db, sqlite, paper, refresh, ask } = directory();
  t.after(() => sqlite.close());
  paper("a", ["left"], "Left.", ["E", "Both", "Humans"]);
  paper("b", ["right"], "Right", ["S", "Both", "Female"]);
  paper("a-copy", ["left"], "LEFT", ["e", "s"]);
  paper("shared", ["right"], "Shared only", ["Both", "Humans", "Female"]);
  paper("too-late", ["left"], "Outside the first twelve", ["e", ...Array(11).fill("x"), "s"]);
  for (let i = 0; i < 257; i++) {
    paper("p" + (1000+i), ["left"], "Paper " + i, [" E ", "E", "e", " E ", "S", "D", "M", "  "]);
  }
  refresh();
  const version = () => sqlite.prepare("SELECT n FROM research_summary_publications WHERE field='journal-index'").get()?.n;
  const ids = (term: string) => sqlite.prepare("SELECT ids FROM research_journal_terms WHERE term=? ORDER BY part")
    .all(term).map(row => JSON.parse(row.ids as string) as string[]);
  assert.equal(version(), 2);
  const all = Array.from({ length: 257 }, (_, i) => "p" + (1000+i));
  for (const term of ["d","e","m","s"]) {
    const pages = ids(term);
    assert.equal(pages[0].length, 256);
    assert.deepEqual(pages.flat().filter(id => id.startsWith("p")), all);
  }
  assert.deepEqual(ids(""), []);
  assert.ok(!ids("s").flat().includes("too-late"));
  for (const operation of ["INSERT", "UPDATE", "DELETE"]) {
    sqlite.exec(`CREATE TEMP TRIGGER unchanged_${operation} AFTER ${operation} ON research_journal_terms
      BEGIN SELECT RAISE(ABORT, 'Unchanged postings were rewritten'); END`);
  }
  refresh();
  for (const op of ["INSERT", "UPDATE", "DELETE"]) sqlite.exec("DROP TRIGGER unchanged_" + op);
  const selection = "mode=between&a=a&b=b";
  const prepare = db.prepare;
  const statements: string[] = [];
  db.prepare = (sql: string) => { statements.push(sql); return prepare(sql); };
  const fast = await ask(selection);
  assert.equal(fast.total, 257);
  assert.equal(fast.papers[0].detail, " E ,E,e ↔ S");
  assert.deepEqual(fast.papers.map(p => p.id), all.slice(0,20));
  assert.match(fast.note, /titles matching either endpoint/);
  const statement = statements.find(sql => sql.includes("research_journal_terms"))!;
  assert.ok(statement, "indexed bridge statement");
  const plan = sqlite.prepare("EXPLAIN QUERY PLAN " + statement).all('["e"]','["e","s"]',"a","b","Left.","Right").map(row => row.detail);
  assert.ok(plan.some(step => /^SEARCH j USING PRIMARY KEY/.test(String(step))), plan.join(" | "));
  assert.equal(plan.filter(step => /^SEARCH i USING PRIMARY KEY/.test(String(step))).length, 2, plan.join(" | "));
  // A previous writer recreates the publication summary with version 1. No
  // heading table is required then, and even a leftover one must be ignored.
  sqlite.exec("UPDATE research_summary_publications SET n=1 WHERE field='journal-index'; DELETE FROM research_journal_terms");
  assert.deepEqual(await ask(selection), fast);
  sqlite.exec("DROP TABLE research_journal_terms");
  assert.deepEqual(await ask(selection), fast);
  refresh();
  sqlite.exec("INSERT INTO publication_removals(id) VALUES('p1000')");
  assert.equal(await journalData(db, new URLSearchParams(selection)), undefined);
  sqlite.exec("UPDATE research_listings SET record=json_set(record,'$.terms',json('[\"New\"]')) WHERE id='p1001'");
  refresh();
  assert.equal((await ask(selection)).total, 255);
  assert.deepEqual(ids("m"), [all.slice(2)]);
  assert.deepEqual(ids("new"), [["p1001"]]);
  assert.ok(!ids("s").flat().includes("p1000"));
  sqlite.exec("DELETE FROM research_listings");
  refresh();
  assert.equal(sqlite.prepare("SELECT count(*) n FROM research_journal_terms").get()?.n, 0);
});

test("implicit and explicit default bridge IDs share projections in the same order only", async t => {
  const { db, sqlite, paper, refresh, ask } = directory();
  t.after(() => sqlite.close());
  const a = "doi:10.1080/15563650.2025.2500601", b = "doi:10.1001/jamadermatol.2024.4253";
  paper(a, ["left"], "Left", ["Fentanyl"]);
  paper(b, ["right"], "Right", ["Wounds"]);
  paper("match", ["left"], "Third", ["Wounds","Fentanyl"]);
  refresh();
  const cache = new Map<string, Response>();
  db.projections = { build: "test", directoryDb: db, store: {
    put: async (key: Request, response: Response) => { cache.set(key.url, response); },
    match: async (key: Request) => cache.get(key.url)?.clone(),
  } };
  const first = await ask("mode=between");
  assert.equal(first.papers[0].detail, "Fentanyl ↔ Wounds");
  const size = cache.size;
  assert.ok(size > 0);
  for (const suffix of ["&a="+a, "&b="+b, "&b="+b+"&a="+a]) {
    assert.equal(JSON.stringify(await ask("mode=between"+suffix)), JSON.stringify(first));
    assert.equal(cache.size, size);
  }
  assert.equal((await ask("mode=between&a="+b+"&b="+a)).papers[0].detail, "Wounds ↔ Fentanyl");
  sqlite.exec("INSERT INTO publication_removals(id) VALUES('match')");
  assert.equal(await journalData(db, new URLSearchParams("mode=between")), undefined);
  refresh();
  assert.equal((await ask("mode=between")).total, 0);
});

test("shelves and topics count the same papers as the legacy reader across selections", async t => {
  const { db, sqlite, paper, refresh, ask } = directory();
  t.after(() => sqlite.close());
  paper("p1", ["left","unit","right"], "Joint", ["one"]);
  paper("p2", ["left"], "Lower case", [], { venue: "nature" });
  paper("p3", ["right"], "Early version", [], { type: "preprint" });
  paper("p4", [], "No root", [], { venue: "J" });
  paper("p5", ["right"], "Other field", [], { venue: "J", topic: "Unassigned" });
  paper("p6", ["left"], "Partial year", [], { venue: "J", published: new Date().getUTCFullYear()+"-01-01" });
  refresh();
  const queries = ["mode=shelves","mode=shelves&pick=J","mode=shelves&search=nature","mode=shelves&search=absent",
    "mode=topics","mode=topics&pick=left","mode=topics&pick=right","mode=topics&pick=nobody","mode=topics&topic=Clinical+care"];
  const all = () => Promise.all(queries.map(ask));
  const fast = await all();
  assert.equal(fast[2].total, 2);
  assert.equal(fast[4].total, 4);
  assert.equal(fast[5].total, 2);
  assert.equal(fast[6].total, 2);
  assert.match(fast[4].marks.find(m => m.key==="right")!.text, /2 of 3/);
  sqlite.exec("UPDATE research_summary_publications SET n=1 WHERE field='journal-index'; UPDATE research_summary_publications SET n=999 WHERE field IN ('journal-topic','journal-shelf')");
  assert.deepEqual(await all(), fast);
  refresh();
  const cache = new Map<string, Response>();
  db.projections = { build: "test", directoryDb: db, store: {
    put: async (key: Request, response: Response) => { cache.set(key.url, response); },
    match: async (key: Request) => cache.get(key.url)?.clone(),
  } };
  const prepare = db.prepare;
  let shelfQueries = 0;
  db.prepare = (sql: string) => {
    if (sql.includes("field='journal-shelf'")) shelfQueries++;
    return prepare(sql);
  };
  await ask("mode=shelves");
  await ask("mode=shelves&pick=J");
  assert.equal(shelfQueries, 1);
  await ask("mode=shelves&search=nature");
  assert.equal(shelfQueries, 2);
  sqlite.exec("INSERT INTO publication_removals(id) VALUES('p1')");
  assert.equal(await journalData(db, new URLSearchParams("mode=shelves")), undefined);
  refresh();
  assert.equal((await ask("mode=shelves&search=nature")).total, 1);
  assert.equal((await ask("mode=topics&pick=left")).total, 1);
  assert.equal(shelfQueries, 3);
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
  const counts = () => sql.filter(q => q.includes("field='journal-topic'")).length;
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

test("bylines include later headings and use complete candidate sets on every page", async t => {
  const {db,sqlite,paper,refresh,ask}=directory();
  t.after(()=>sqlite.close());
  for (let i=0;i<25;i++) {
    const terms=i===24 ? [...Array(12).fill("other"),"Study | design"] : ["Study | design","Study | design","Depression"];
    paper("pmid:"+(111+i),["left"],"Record "+i,terms);
  }
  paper("space",["left"],"Whitespace",[" Study | design "]);
  paper("review",["left"],"Review",["Study | design"],{type:"review"});
  paper("unknown",["left"],"Blank author count",["Study | design"],{author_count:null});
  refresh();
  const prepare=db.prepare, sql:string[]=[];
  db.prepare=(q:string)=>{sql.push(q);return prepare(q);};
  const choice="mode=bylines&a=Study+%7C+design&b=Depression&cut=5";
  const band=choice+"&pick=study+%7C+design%7C5";
  const overview=await ask(choice);
  assert.equal(overview.total,25);
  assert.equal(overview.papers.length,20);
  assert.equal(Object.hasOwn(overview,"bylineIds"),false);
  const first=await ask(band), next=await ask(band+"&page=2");
  assert.equal(first.total,25);
  assert.equal(next.papers.length,5);
  assert.deepEqual([...first.papers,...next.papers].map(p=>p.id),Array.from({length:25},(_,i)=>"pmid:"+(111+i)));
  assert.ok(sql.some(q=>q.includes("research_journal_terms")));
  assert.ok(sql.some(q=>q.includes("j.id IN (SELECT value FROM json_each(?)) AND j.type='article'")));
  assert.equal((await ask(choice+"&pick=invalid")).total,overview.total);
  sqlite.exec("UPDATE research_summary_publications SET n=1 WHERE field='journal-index'; DELETE FROM research_journal_terms");
  sql.length=0;
  assert.deepEqual((await ask(band+"&page=2")).papers,next.papers);
  assert.ok(!sql.some(q=>q.includes("research_journal_terms")));
  sqlite.exec("INSERT INTO publication_removals(id) VALUES('pmid:135')");
  assert.equal(await journalData(db,new URLSearchParams(band)),undefined);
  refresh();
  assert.equal((await ask(band)).total,24);
});

test("bylines keep exact live filtering for large selections and long identifiers",async t=>{
  const {db,sqlite,paper,refresh,ask}=directory();
  t.after(()=>sqlite.close());
  for (let n=0;n<1025;n++) paper("pmid:"+(20000+n),["left"],"Article "+n,["Humans","Trial"]);
  paper("doi:"+"long".repeat(40),["left"],"Long identifier",["Rare"]);
  refresh();
  const prepare=db.prepare, sql:string[]=[];
  db.prepare=(q:string)=>{sql.push(q);return prepare(q);};
  const broad=await ask("mode=bylines&a=Humans&b=Trial&cut=5&page=52");
  assert.equal(broad.total,1025);
  assert.equal(broad.papers.length,5);
  assert.ok(!sql.some(q=>q.includes("research_journal_terms")));
  const long=await ask("mode=bylines&a=Rare&pick=rare%7C5");
  assert.equal(long.total,1);
  assert.equal(long.papers[0].id,"doi:"+"long".repeat(40));
  assert.ok(!sql.some(q=>q.includes("j.id IN (SELECT value FROM json_each(?)) AND j.type='article'")));
});

test("byline buckets keep exact non-ASCII subject labels and recognize older folded links",async t=>{
  const {sqlite,paper,refresh,ask}=directory();
  t.after(()=>sqlite.close());
  paper("upper",["left"],"Capital Greek beta",["Β-catenin"]);
  paper("lower",["right"],"Lowercase Greek beta",["β-catenin"]);
  refresh();
  const q="mode=bylines&a=Β-Catenin&b=tissue&cut=5";
  const summary=await ask(q);
  assert.equal(summary.total,1);
  assert.equal(summary.marks.find(m=>m.key==="Β-catenin|5")?.a,1);
  const saved=await ask(q+"&pick=β-catenin%7C5");
  assert.equal(saved.choices.pick,"Β-catenin|5");
  assert.deepEqual(saved.papers.map(p=>p.id),["upper"]);
  const pair="mode=bylines&a=Β-catenin&b=β-catenin&cut=5";
  assert.equal((await ask(pair)).total,2);
  assert.deepEqual((await ask(pair+"&pick=β-catenin%7C5")).papers.map(p=>p.id),["lower"]);
  assert.deepEqual((await ask(pair+"&pick=Β-catenin%7C5")).papers.map(p=>p.id),["upper"]);
});
