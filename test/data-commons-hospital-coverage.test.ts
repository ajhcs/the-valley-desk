import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { CommonsDb } from "../src/data/commons";
import { hospitalCoverageApi, hospitalCoverageView } from "../src/data/commons-hospital-coverage";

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
    assert.match(matrix.content,/name="site" required/);
    assert.doesNotMatch(matrix.content,/value="nj:2"/);
    assert.match(matrix.content,/aria-describedby="coverage-scroll" tabindex="0"/);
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
