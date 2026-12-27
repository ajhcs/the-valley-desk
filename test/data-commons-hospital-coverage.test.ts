import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { CommonsDb } from "../src/data/commons";
import { hospitalCoverageApi, hospitalCoverageView, researchRoster } from "../src/data/commons-hospital-coverage";

function fixture() {
  const db = new DatabaseSync(":memory:");
  for (const file of ["0001_valley_data_commons","0003_reviewed_records","0005_hospital_site_coverage"])
    db.exec(readFileSync("migrations-data/" + file + ".sql","utf8"));
  db.exec(`INSERT INTO hospital_coverage_domains VALUES ('quality','Hospital quality',0),('energy','Building energy',1);
    INSERT INTO hospital_coverage_sources VALUES ('cms','hospital-quality','CMS scores','https://example.org/quality');
    INSERT INTO hospital_coverage_sources VALUES ('phl',NULL,'Energy properties','https://example.org/energy');
    INSERT INTO commons_sources VALUES ('hospital-quality','cms','CMS','CMS','https://example.org/quality','https://example.org/terms',NULL,'2026-12-02','r',10,1);`);
  const evidence = {source_id:"cms", subject_id:"facility:123", scope:"provider", evidence_url:"https://example.org/verified", evidence_locator:"Facility 123", availability:"values"};
  const missing = {status:"no_match",matches:[],note:"No reviewed crosswalk."};
  const sites = db.prepare("INSERT INTO hospital_coverage_sites VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  sites.run("pa:1","Regional A","PA","42101","https://example.org/pa","101 Main","Philadelphia","General","19104","inpatient","active",1,"site pa:1",
    JSON.stringify({quality:{status:"matched",matches:[evidence]},energy:{status:"no_match",matches:[],note:"No property match."}}));
  sites.run("nj:2","Regional B","NJ","34007","https://example.org/nj","202 Main","Camden","General","08103","outpatient","active",0,"site nj:2",
    JSON.stringify({quality:missing,energy:{status:"not_applicable",matches:[],note:"Outside city."}}));
  const unlinked = {domain:"energy",source_id:"phl",subject_id:"property:90",display_name:"@unlinked",scope:"property",
    county_fips:"42101",evidence_url:"https://example.org/property-90",note:"Address has no verified roster match."};
  db.prepare("INSERT INTO hospital_coverage_unmatched VALUES (?,?,?,?,?)").run("energy","phl","property:90","42101",JSON.stringify(unlinked));
  const d1 = {prepare(sql: string) { const all = (...values: string[]) => ({results:db.prepare(sql).all(...values)});
    return {all:async()=>all(),bind:(...values:string[])=>({all:async()=>all(...values)})};}} as CommonsDb;
  return {db,d1};
}

test("research fetches only its roster while filtered checklists keep the full regional denominator", async t => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const queries: string[] = [];
  const counted: CommonsDb = { prepare(sql) { queries.push(sql); return d1.prepare(sql); } };
  const checklist = async (query: string) => {
    queries.length = 0;
    return (await hospitalCoverageApi(counted, new URLSearchParams(query))).json();
  };
  const full = await checklist("");
  assert.equal(queries.length, 4);
  for (const filter of ["site=nj:2", "county=Philadelphia"]) {
    const selected = await checklist(filter);
    assert.equal(selected.sites.length, 1);
    assert.equal(selected.regional_sites, 2);
    assert.equal(selected.regional_hospitals, 1);
    assert.deepEqual(selected.counties, full.counties);
  }
  for (const inpatient of [true, false]) {
    queries.length = 0;
    const roster = await researchRoster(counted, inpatient);
    assert.equal(queries.length, 3);
    assert.deepEqual(roster.sites, full.sites.filter((s: { in_hospital_denominator: boolean }) =>
      s.in_hospital_denominator === inpatient));
    assert.ok(queries.some(q => q.includes("WHERE in_hospital_denominator=" + Number(inpatient))));
  }
  db.exec("UPDATE commons_sources SET active=0 WHERE source_id='cms'");
  const held = await researchRoster(d1, true);
  assert.equal(held.sites[0]!.domains.quality!.status, "held");
  assert.doesNotMatch(JSON.stringify(held), /example.org\/verified|facility:123/);
});

test("a malformed site stays isolated to its roster and cannot silently pass as complete", async t => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const valid = await researchRoster(d1, true);
  db.exec("UPDATE hospital_coverage_sites SET domains='{}' WHERE id='nj:2'");
  assert.deepEqual(await researchRoster(d1, true), valid);
  await assert.rejects(researchRoster(d1, false));
  await assert.rejects(hospitalCoverageApi(d1, new URLSearchParams()));
});

test("matrix counts distinct roster sites even without matches and exports unlinked subjects", async () => {
  const {db,d1} = fixture();
  try {
    const p = new URLSearchParams();
    const result = await (await hospitalCoverageApi(d1,p)).json();
    assert.equal(result.regional_sites,2); assert.equal(result.regional_hospitals,1); assert.equal(result.selected_sites,2);
    assert.deepEqual(result.domains.map((d:{eligible_sites:number})=>d.eligible_sites),[2,1]);
    const selected = await (await hospitalCoverageApi(d1,new URLSearchParams({county:"Camden"}))).json();
    assert.equal(selected.sites[0].id,"nj:2"); assert.equal(selected.unmatched.length,0); assert.equal(selected.regional_sites,2); assert.equal(selected.selected_hospitals,0);
    const detail = await hospitalCoverageView(d1,new URLSearchParams({site:"pa:1"}));
    assert.match(detail.content,/class="hospital-checklist"/);
    assert.match(detail.content,/data-coverage="matched"><h3>Hospital quality/);
    assert.match(detail.content,/data-coverage="no_match"><h3>Building energy/);
    assert.match(detail.content,/No property match/);
    assert.match(detail.content,/value="nj:2"/);
    const matrix = await hospitalCoverageView(d1,new URLSearchParams({county:"42101",domain:"quality"}));
    assert.match(matrix.content,/name="domain" value="quality"/);
    const tail = await hospitalCoverageView(d1,new URLSearchParams({county:"42101",domain:"energy",unmatched_page:"1000"}));
    assert.match(tail.content,/No unmatched entities on this page/);
    assert.match(tail.content,/view=hospital-coverage&amp;county=42101&amp;domain=energy#unmatched">First page/);
    assert.doesNotMatch(tail.content,/unmatched_page=999/);
    assert.match(matrix.content,/name="site" required/);
    assert.doesNotMatch(matrix.content,/value="nj:2"/);
    assert.match(matrix.content,/aria-describedby="coverage-scroll" tabindex="0"/);
    assert.match(matrix.content,/class="data-table domain-summary"[^]*<span aria-hidden="true">Matched sites<\/span>\d+<\/td><td><span aria-hidden="true">Eligible sites<\/span>\d+/);
    assert.match(detail.content,/Facility 123/); assert.match(detail.content,/example.org\/verified/);
    assert.match((await hospitalCoverageView(d1,p)).content,/Regional A/);
    const download = await hospitalCoverageApi(d1,new URLSearchParams({format:"csv"}));
    const body = await download.text();
    assert.match(download.headers.get("content-disposition") || "",/hospital-coverage.csv/);
    assert.equal(body.match(/^site_domain,/gm)?.length,4); assert.match(body,/unmatched_subject/);
    assert.match(body,/'@unlinked/);
    const compact = await hospitalCoverageApi(d1,new URLSearchParams({layout:"sites",format:"csv"}));
    assert.match(compact.headers.get("content-disposition") || "",/inpatient-hospital-sites.csv/);
    const compactRows = (await compact.text()).trim().split(/\r?\n/);
    assert.equal(compactRows.length,2);
    assert.equal(compactRows[0],"site_id,site_name,county_fips,county,state,site_url,roster_url,price_coverage,quality,energy");
    assert.match(compactRows[1]!,/pa:1,Regional A,42101,Philadelphia,PA,https:\/\/thevalleydesk.org.*matched,no_match$/);
    const countyFile = await hospitalCoverageApi(d1,new URLSearchParams({layout:"sites",format:"csv",county:"Camden"}));
    assert.equal((await countyFile.text()).trim(),compactRows[0]);

    const missing = await hospitalCoverageApi(d1,new URLSearchParams({county:"34007",site:"pa:1"})); assert.equal(missing.status,404);
    await assert.rejects(hospitalCoverageApi(d1,new URLSearchParams({county:"unknown"})),/Unknown county/);
    await assert.rejects(hospitalCoverageApi(d1,new URLSearchParams({domain:"unknown"})),/Unknown reporting domain/);
  } finally {db.close();}
});

test("a held or unloaded wave withdraws the source, links and identifiers from every coverage surface", async () => {
  const {db,d1} = fixture();
  try {
    db.prepare("UPDATE commons_sources SET active=0 WHERE source_id=?").run("cms");
    const p = new URLSearchParams({site:"pa:1"});
    const result = await (await hospitalCoverageApi(d1,p)).json();
    assert.equal(result.sites[0].domains.quality.status,"held");
    assert.equal(result.sources.some((s:{id:string})=>s.id==="cms"),false);
    const values=[JSON.stringify(result), (await hospitalCoverageView(d1,p)).content,
      await (await hospitalCoverageApi(d1,new URLSearchParams({format:"csv"}))).text()];
    for(const v of values) assert.doesNotMatch(v,/example.org\/verified|facility:123/);
  } finally {db.close();}
});

test("the checklist reads only reported facts whose active source and exact scope match the site and domain", async () => {
  const {db, d1} = fixture();
  try {
    const priceSource = "hospital-evidence-regional-ibx-tic-institutional-price-facts";
    const archive = "https://example.org/unreachable-archive.gz";
    const qualitySource = "hospital-evidence-quality";
    db.prepare("INSERT INTO hospital_coverage_domains VALUES ('prices','Prices',2)").run();
    const loadSource = (id: string, title: string, href: string) => {
      db.prepare("INSERT INTO hospital_coverage_sources VALUES (?,'hospital-evidence',?,?)").run(id,title,href);
      db.prepare("INSERT INTO commons_sources VALUES ('hospital-evidence',?,?,?,?,?,NULL,'2026-12-21','r',12,1)").run(id,title,title,href,"https://example.org/terms");
    };
    loadSource(priceSource,"Issuer filing","https://example.org/publisher");
    loadSource(qualitySource,"State health department","https://example.org/quality");
    loadSource("hospital-evidence-other","Unmatched publisher","https://example.org/other");
    const match = (source_id: string, scope: string, evidence_url: string) =>
      ({source_id, subject_id:"pa:1", scope, evidence_url, record_url:evidence_url, availability:"values"});
    db.prepare("UPDATE hospital_coverage_sites SET domains=? WHERE id='pa:1'").run(JSON.stringify({
      quality:{status:"matched",matches:[match(qualitySource,"provider","https://example.org/quality")]},
      energy:{status:"no_match",matches:[]},
      prices:{status:"matched",matches:[match(priceSource,"site",archive)]},
    }));
    db.exec("UPDATE hospital_coverage_sites SET domains=json_set(domains,'$.prices',json('{\"status\":\"no_match\",\"matches\":[]}')) WHERE id='nj:2'");
    const insert = db.prepare("INSERT INTO commons_records VALUES (?,'hospital-evidence',?,?,'hospital-site',?,?,?,?,?,?,?,?,?)");
    const record = (id: string, source: string, subject: string, kind: string, fields: object, status = "reported", evidence = "https://example.org/quality") =>
      insert.run(id,source,subject,kind,"2024","2025",null,status,id,evidence,"Source row 4",JSON.stringify(fields));
    const quality = {measure:"Reported incidents",value:0,unit:"incidents",reporting_scope:"provider",notes:"Counts include several locations.",
      details:{denominator:354,denominator_unit:"patients"}};
    record("right",qualitySource,"pa:1","hospital-quality-evidence",quality);
    record("wrong-scope",qualitySource,"pa:1","hospital-quality-evidence",{...quality,measure:"Wrong scope",reporting_scope:"site"});
    record("wrong-domain",qualitySource,"pa:1","hospital-capacity-evidence",{...quality,measure:"Wrong domain"});
    record("wrong-site",qualitySource,"nj:2","hospital-quality-evidence",{...quality,measure:"Wrong site"});
    record("wrong-source","hospital-evidence-other","pa:1","hospital-quality-evidence",{...quality,measure:"Wrong source"});
    record("suppressed",qualitySource,"pa:1","hospital-quality-evidence",{...quality,measure:"Suppressed measure"},"suppressed");
    record("archive",priceSource,"pa:1","hospital-price-evidence",{
      measure:"Negotiated inpatient bundle rate",value:1520.14,unit:"USD per inpatient bundle",reporting_scope:"site",
      notes:"The payer file does not assign this amount to a particular plan.",
      details:{billing_code_type:"MS-DRG",billing_code:"57",file_last_updated_on:"2026-09-30",index_release:"2026-11",
        payer:"Independence Blue Cross",network:"Independence PPO",setting:"inpatient",
        facility_scope_note:"Applies to the named rehabilitation unit.",provider_ccn:"390035",
        payer_index_affiliations:[{issuer:"Independence Assurance Company",index_url:"https://example.org/issuer-index.json"}]},
    },"reported",archive);
    let reads = 0, holdDuringRead = false;
    const traced: CommonsDb = { prepare(sql) {
      if (sql.includes("r.track='hospital-evidence'")) {
        reads++;
        if (holdDuringRead) db.prepare("UPDATE commons_sources SET active=0 WHERE source_id=?").run(qualitySource);
      }
      return d1.prepare(sql);
    } };
    const page = (query: Record<string,string>) => hospitalCoverageView(traced,new URLSearchParams(query)).then(r => r.content);
    assert.doesNotMatch(await page({}), /Reported incidents|Negotiated inpatient bundle rate/);
    assert.equal(reads,0);
    const all = await page({site:"pa:1"});
    assert.equal(reads,1);
    assert.match(all,/Reported incidents[\s\S]*?<strong>0<\/strong> <span>incidents/);
    assert.match(all,/Provider reporting unit scope/);
    assert.match(all,/354 patients/);
    assert.match(all,/Period <time datetime="2024">2024<\/time> to <time datetime="2025">2025<\/time>/);
    assert.doesNotMatch(all,/Wrong scope|Wrong domain|Wrong site|Wrong source|Suppressed measure/);
    assert.match(all,/<strong>\$1,520\.14<\/strong> <span>per inpatient bundle/);
    assert.match(all,/MS-DRG 57 <span>inpatient<\/span>/);
    assert.match(all,/Independence PPO/);
    assert.match(all,/Applies to the named rehabilitation unit/);
    assert.match(all,/Archived file dated <time/);
    assert.match(all,/https:\/\/example.org\/issuer-index.json/);
    assert.doesNotMatch(all,/href="[^"]*unreachable-archive|code=0?57/);
    const justQuality = await page({site:"pa:1",domain:"quality"});
    assert.match(justQuality,/Reported incidents/);
    assert.doesNotMatch(justQuality,/Negotiated inpatient bundle rate/);
    assert.equal(reads,2);
    holdDuringRead = true;
    assert.doesNotMatch(await page({site:"pa:1",domain:"quality"}),/Reported incidents/);
    assert.equal(reads,3);
    await page({site:"pa:1",domain:"quality"});
    assert.equal(reads,3);
  } finally { db.close(); }
});

test("price-corpus links follow their inventory hold and numeric sources follow the loaded dataset", async () => {
  const {db,d1} = fixture();
  try {
    db.exec(`INSERT INTO hospital_coverage_sources VALUES ('hospital-price-corpus',NULL,'Price files','https://example.org/prices');
      INSERT INTO hospital_coverage_sources VALUES ('regional:cms',NULL,'CMS measures','https://example.org/measures');`);
    const price = {source_id:"hospital-price-corpus",subject_id:"price-file:01",evidence_url:"https://example.org/price-file",
      scope:"reporting_unit",availability:"values",visibility_source_ids:["cms"]};
    const numeric = {...price,source_id:"regional:cms",subject_id:"facility:123",visibility_source_ids:undefined};
    db.prepare("UPDATE hospital_coverage_sites SET domains=? WHERE id='pa:1'").run(JSON.stringify({
      quality:{status:"matched",matches:[numeric]},energy:{status:"matched",matches:[price]},
    }));
    const get = async () => (await (await hospitalCoverageApi(d1,new URLSearchParams({site:"pa:1"}))).json()).sites[0].domains;
    assert.equal((await get()).energy.status,"matched"); assert.equal((await get()).quality.status,"held");
    db.exec(`INSERT INTO datasets VALUES ('regional:cms','CMS','CMS','https://example.org/measures',NULL,'CMS','CMS','observations','2026-12-02',NULL,8,'1');`);
    assert.equal((await get()).quality.status,"matched");
    db.exec("UPDATE commons_sources SET active=0 WHERE source_id='cms'");
    const cells = await get(); assert.equal(cells.quality.status,"held"); assert.equal(cells.energy.status,"held");
    assert.doesNotMatch(JSON.stringify(cells),/example.org\/price-file/);
  } finally {db.close();}
});

test("county price totals separate full indexed rows, older selected codes and publisher lookups", async () => {
  const {db,d1} = fixture();
  try {
    db.exec(`INSERT INTO hospital_coverage_domains VALUES ('prices','Prices',2);
      INSERT INTO hospital_coverage_sources VALUES ('hospital-price-corpus',NULL,'Price files','https://example.org/prices');`);
    const site = db.prepare("SELECT domains FROM hospital_coverage_sites WHERE id='pa:1'").get() as {domains:string};
    const prior = JSON.parse(site.domains);
    const corpus = {source_id:"hospital-price-corpus",subject_id:"price-file:0123",scope:"reporting_unit",evidence_url:"https://example.org/prices",
      record_url:"https://example.org/file",record_locator:"row 104",display_name:"Reporting unit",availability:"values",visibility_source_ids:["cms"]};
    const selected = {...corpus,source_id:"phl",availability:"values",visibility_source_ids:undefined};
    const get = async () => (await (await hospitalCoverageApi(d1,new URLSearchParams({county:"Philadelphia"}))).json());
    const update = (matches: unknown[], status: string) => db.prepare("UPDATE hospital_coverage_sites SET domains=? WHERE id='pa:1'")
      .run(JSON.stringify({...prior,prices:{status,matches}}));
    update([corpus,selected],"matched");
    assert.equal((await get()).inpatient_price_coverage.full_indexed,1);
    assert.equal((await get()).sites[0].price_coverage,"full_indexed");
    const download = await hospitalCoverageApi(d1,new URLSearchParams({county:"Philadelphia",format:"csv"}));
    assert.match(await download.text(),/Reporting unit.*row 104/);
    db.exec("UPDATE commons_sources SET active=0 WHERE source_id='cms'");
    assert.equal((await get()).inpatient_price_coverage.selected_codes_only,1);
    update([{...selected,coverage_basis:"normalized_prices"},selected],"matched");
    assert.equal((await get()).inpatient_price_coverage.standardized_extract,1);
    update([{...selected,availability:"lookup"}],"lookup_only");
    assert.equal((await get()).inpatient_price_coverage.lookup_only,1);
    update([],"no_match");
    assert.equal((await get()).inpatient_price_coverage.no_match,1);
  } finally { db.close(); }
});

test("holding the eligibility evidence leaves just the active publisher lookup", async () => {
  const {db,d1} = fixture();
  const lookup = { source_id:"phl",scope:"reporting_unit",evidence_url:"https://example.org/lookup",availability:"lookup" };
  const excluded = { ...lookup,source_id:"cms",evidence_url:"https://example.org/exclusion",availability:"not_applicable" };
  try {
    db.prepare("UPDATE hospital_coverage_sites SET domains=? WHERE id='pa:1'").run(JSON.stringify({
      quality:{status:"not_applicable",matches:[lookup,excluded],note:"Source type exclusion."},energy:{status:"no_match",matches:[]},
    }));
    const get = async () => (await (await hospitalCoverageApi(d1,new URLSearchParams({site:"pa:1"}))).json()).sites[0].domains.quality;
    assert.equal((await get()).status,"not_applicable");
    db.exec("UPDATE commons_sources SET active=0 WHERE source_id='cms'");
    assert.equal((await get()).status,"lookup_only");
    assert.doesNotMatch(JSON.stringify(await get()),/exclusion/);
  } finally { db.close(); }
});

test("a cost report with every amount blank is not financial evidence, before or after the only source with values is withdrawn", async () => {
  const db = new DatabaseSync(":memory:");
  for (const file of ["0001_valley_data_commons","0003_reviewed_records","0005_hospital_site_coverage"])
    db.exec(readFileSync("migrations-data/" + file + ".sql","utf8"));
  db.exec(`INSERT INTO hospital_coverage_domains VALUES ('finance','Hospital and organizational finances',0);
    INSERT INTO hospital_coverage_sources VALUES ('cms-hospital-cost-report-2022','healthcare-finance','Cost reports 2022','https://example.org/cms');
    INSERT INTO hospital_coverage_sources VALUES ('phc4-hospital-finance-2025','hospital-finance','PHC4 finance','https://example.org/phc4');
    INSERT INTO commons_sources VALUES ('healthcare-finance','cms-hospital-cost-report-2022','CMS','Cost reports','https://example.org/cms','https://example.org/terms',NULL,'2026-12-13','r',3,1);
    INSERT INTO commons_sources VALUES ('hospital-finance','phc4-hospital-finance-2025','PHC4','Finance','https://example.org/phc4','https://example.org/terms',NULL,'2026-12-13','r',1,1);`);
  const cms = (subject: string, availability: string) => ({source_id:"cms-hospital-cost-report-2022", subject_id:subject, scope:"provider", evidence_url:"https://example.org/pos", evidence_locator:"CCN", record_locator:"rpt_rec_num 1", availability});
  const phc4 = {source_id:"phc4-hospital-finance-2025", subject_id:"pa:1", scope:"site", evidence_url:"https://example.org/phc4", evidence_locator:"PHC4", availability:"values"};
  const sites = db.prepare("INSERT INTO hospital_coverage_sites VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  // pa:1 and pa:2 share a provider whose only filing has six blank amounts; pa:3 reported a zero.
  const lookup = "The reporting unit or source file is identified; no reportable value was verified.";
  sites.run("pa:1","Blank filer with PHC4","PA","42101","https://example.org/1","1 Main","Philadelphia","General","19104","hospital","open",1,"pa:1",
    JSON.stringify({finance:{status:"matched",matches:[cms("facility:393309","unavailable"),phc4]}}));
  sites.run("pa:2","Blank filer campus","PA","42101","https://example.org/2","2 Main","Philadelphia","General","19104","hospital","open",1,"pa:2",
    JSON.stringify({finance:{status:"lookup_only",matches:[cms("facility:393309","unavailable")],note:lookup}}));
  sites.run("pa:3","Zero filer","PA","42017","https://example.org/3","3 Main","Doylestown","General","18901","hospital","open",1,"pa:3",
    JSON.stringify({finance:{status:"matched",matches:[cms("facility:390000","values")]}}));
  const d1 = {prepare(sql: string) { const all = (...values: string[]) => ({results:db.prepare(sql).all(...values)});
    return {all:async()=>all(),bind:(...values:string[])=>({all:async()=>all(...values)})};}} as CommonsDb;
  try {
    const finance = new URLSearchParams({domain:"finance"});
    const before = await (await hospitalCoverageApi(d1,finance)).json();
    const source = (m: typeof before, id: string) => m.sources.find((s:{id:string})=>s.id===id);
    assert.deepEqual(before.domains[0].hospital_counts,{matched:2,lookup_only:1,no_match:0,not_applicable:0,held:0});
    assert.deepEqual([source(before,"cms-hospital-cost-report-2022").linked_sites,source(before,"cms-hospital-cost-report-2022").matched_hospitals],[3,1]);
    assert.equal(source(before,"phc4-hospital-finance-2025").matched_hospitals,1);
    const csv = await (await hospitalCoverageApi(d1,new URLSearchParams({domain:"finance",format:"csv"}))).text();
    assert.equal(csv.split(/\r?\n/).filter((l)=>l.includes("facility:393309") && l.includes(",unavailable,")).length,2);
    assert.doesNotMatch(csv,/facility:393309[^\n]*,values,/);
    const page = await hospitalCoverageView(d1,new URLSearchParams({site:"pa:2"}));
    assert.match(page.content,/data-coverage="lookup_only"><h3>Hospital and organizational finances<\/h3><strong>Lookup only/);

    // Withdraw the only source with values for pa:1: the blank filing must not keep it matched.
    db.prepare("UPDATE commons_sources SET active=0 WHERE source_id=?").run("phc4-hospital-finance-2025");
    const after = await (await hospitalCoverageApi(d1,finance)).json();
    assert.equal(after.sites.find((s:{id:string})=>s.id==="pa:1").domains.finance.status,"lookup_only");
    assert.deepEqual(after.domains[0].hospital_counts,{matched:1,lookup_only:2,no_match:0,not_applicable:0,held:0});
    assert.equal(source(after,"cms-hospital-cost-report-2022").matched_hospitals,1);
    assert.equal(source(after,"phc4-hospital-finance-2025"),undefined);
    const sitesCsv = (await (await hospitalCoverageApi(d1,new URLSearchParams({format:"csv",layout:"sites"}))).text()).trim().split(/\r?\n/);
    assert.deepEqual(sitesCsv.slice(1).map((l)=>l.split(",").at(-1)),["lookup_only","lookup_only","matched"]);
  } finally {db.close();}
});
