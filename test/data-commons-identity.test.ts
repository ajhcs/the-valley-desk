import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { serveCommonsApi, serveCommonsPage, type CommonsDb } from "../src/data/commons";

const origin = "https://example.org";
const cms = "https://data.cms.gov/cost-report-2024.csv", pos = "https://data.cms.gov/pos.csv";

function database(migrations = ["0001_valley_data_commons", "0003_reviewed_records", "0005_hospital_site_coverage", "0006_institution_identity"]) {
  const sql = new DatabaseSync(":memory:");
  for (const file of migrations) sql.exec(readFileSync(`migrations-data/${file}.sql`, "utf8"));
  sql.exec("ALTER TABLE observations ADD COLUMN marks TEXT NOT NULL DEFAULT ''"); // 0019, for the one table these views read
  const db = { prepare(query: string) {
    const select = <T>(args: unknown[]) => Promise.resolve({ results: sql.prepare(query).all(...args as never[]) as T[] });
    return { all: <T>() => select<T>([]), bind: (...args: unknown[]) => ({ all: <T>() => select<T>(args) }) };
  } } as CommonsDb;
  return { sql, db };
}

function fixture(identity = true) {
  const { sql, db } = database(identity ? undefined : ["0001_valley_data_commons", "0003_reviewed_records", "0005_hospital_site_coverage"]);
  const slug = "net-patient-revenue";
  sql.prepare("INSERT INTO datasets VALUES('regional:cms-hospital-cost-report-2024','Cost report 2024','CMS',?,'','CMS 2024','CMS notice','observations','2026-12-01',NULL,4,'r1')").run(cms);
  sql.prepare(`INSERT INTO measures VALUES('cms-hospital-cost-report-2024/${slug}','regional:cms-hospital-cost-report-2024','Net patient revenue','USD','Hospital finances','Net Patient Revenue','["facility"]',NULL,NULL,4)`).run();
  const geo = sql.prepare("INSERT INTO geographies VALUES(?,'facility',?,?,?)");
  const value = sql.prepare(`INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cms-hospital-cost-report-2024/${slug}',?,'2024-01-01/2024-12-31','','','',?,?,NULL,NULL,0,?)`);
  for (const [ccn, name, county, report, amount] of [["310014", "COOPER UNIVERSITY HOSPITAL", "34007", "825412", 1_763_985_000], ["314005", "ANCORA PSYCHIATRIC HOSPITAL", "34007", "825601", 50_000_000],
    ["399999", "UNCONFIRMED HOSPITAL", "42017", "900001", 10_000_000], ["398888", "UNREVIEWED HOSPITAL", "42017", "900002", 5_000_000]] as const) {
    geo.run("facility:" + ccn, ccn, name, county);
    value.run("facility:" + ccn, report, amount, county);
  }
  if (identity) {
    sql.exec(`
      INSERT INTO institution_entities VALUES
        ('site:nj:NJ10402','site','COOPER UNIVERSITY HOSPITAL','NJ','hospital-roster','https://data.nj.gov/resource/mrzk-zrvp.json?facid=NJ10402','NJ DOH FACID NJ10402'),
        ('site:nj:burlington-campus','site','COOPER BURLINGTON CAMPUS','NJ','hospital-roster','https://example.org/campus','Campus page'),
        ('site:nj:state-ancora','site','ANCORA PSYCHIATRIC HOSPITAL','NJ','hospital-roster','https://example.org/ancora','Ancora'),
        ('provider:310014','medicare_provider','COOPER UNIVERSITY HOSPITAL','NJ','cms-ccn','${cms}','CCN 310014'),
        ('provider:314005','medicare_provider','ANCORA PSYCHIATRIC HOSPITAL','NJ','cms-ccn','${cms}','CCN 314005'),
        ('provider:399999','medicare_provider','UNCONFIRMED HOSPITAL','PA','cms-ccn','${cms}','CCN 399999'),
        ('reporter:cms-cost-report:310014','financial_reporter','COOPER UNIVERSITY HOSPITAL','NJ','cms-cost-report','${cms}','Provider CCN 310014'),
        ('reporter:cms-cost-report:314005','financial_reporter','ANCORA PSYCHIATRIC HOSPITAL','NJ','cms-cost-report','${cms}','Provider CCN 314005'),
        ('reporter:cms-cost-report:399999','financial_reporter','UNCONFIRMED HOSPITAL','PA','cms-cost-report','${cms}','Provider CCN 399999'),
        ('reporter:irs-990:210634462','financial_reporter','The Cooper Health System','NJ','irs-990','https://example.org/990.xml','EIN 210634462'),
        ('price-file-host:www.cooperhealth.org','price_file_host','www.cooperhealth.org',NULL,'price-index','https://example.org/cms-hpt.txt','index');
      INSERT INTO institution_identifiers VALUES
        ('site:nj:NJ10402','roster-site','nj:NJ10402','','https://example.org/roster','Roster'),
        ('site:nj:NJ10402','npi','1234567890','organizational-npi','https://example.org/npi','NPI record'),
        ('provider:310014','cms-ccn','310014','','${cms}','CCN'),
        ('reporter:irs-990:210634462','irs-ein','210634462','','https://example.org/990.xml','EIN');
      INSERT INTO institution_links VALUES
        ('site:nj:NJ10402','provider:310014','reporting-facility',NULL,NULL,'2026-10','hospital-roster','${pos}','POS Q3 2026, 310014'),
        ('site:nj:burlington-campus','provider:310014','shared-reporting-unit',NULL,NULL,'2026-10','hospital-roster','${pos}','POS Q3 2026, 310014 campus'),
        ('site:nj:state-ancora','provider:314005','reporting-facility',NULL,NULL,NULL,'hospital-roster','${pos}','Ancora enrollment'),
        ('reporter:cms-cost-report:310014','provider:310014','files_cost_report_for','2023-01-01','2024-12-31',NULL,'cms-cost-report','${cms}','two reports'),
        ('reporter:cms-cost-report:314005','provider:314005','files_cost_report_for','2024-07-01','2025-06-30',NULL,'cms-cost-report','${cms}','one report'),
        ('reporter:cms-cost-report:399999','provider:399999','files_cost_report_for','2024-01-01','2024-12-31',NULL,'cms-cost-report','${cms}','one report'),
        ('site:nj:NJ10402','reporter:irs-990:210634462','billing-organization',NULL,NULL,NULL,'hospital-roster','https://example.org/mrf.csv','Price-file EIN'),
        ('site:nj:NJ10402','price-file-host:www.cooperhealth.org','price_file_hosted_by',NULL,NULL,NULL,'price-index','https://example.org/cms-hpt.txt','cms-hpt.txt lists Cooper. Hosting only, not ownership or control.');
      INSERT INTO institution_reports VALUES
        ('cms-cost-report:827623','reporter:cms-cost-report:310014','regional:cms-hospital-cost-report-2023','827623','2023-01-01','2023-12-31',1,'${cms}','rpt 827623'),
        ('cms-cost-report:825412','reporter:cms-cost-report:310014','regional:cms-hospital-cost-report-2024','825412','2024-01-01','2024-12-31',1,'${cms}','rpt 825412'),
        ('cms-cost-report:825601','reporter:cms-cost-report:314005','regional:cms-hospital-cost-report-2024','825601','2024-07-01','2025-06-30',1,'${cms}','rpt 825601'),
        ('cms-cost-report:900001','reporter:cms-cost-report:399999','regional:cms-hospital-cost-report-2024','900001','2024-01-01','2024-12-31',1,'${cms}','rpt 900001'),
        ('irs-990:202503219349324655','reporter:irs-990:210634462','regional:irs-990-hospital-filings','202503219349324655','2024-01-01','2024-12-31',1,'https://example.org/990.xml','return');
      INSERT INTO institution_counties VALUES
        ('site:nj:NJ10402','','located','34007','Camden','','placed','resolved','Roster address and county','https://example.org/roster','NJ DOH FACID NJ10402','2026-12-13',''),
        ('site:nj:burlington-campus','','located','34005','Burlington','','placed','resolved','Roster address and county','https://example.org/campus','Campus','2026-12-13',''),
        ('site:nj:state-ancora','','located','34007','Camden','','placed','resolved','Roster address and county','https://example.org/ancora','Ancora','2026-12-13',''),
        ('provider:310014','','provider_file','34007','Camden','CAMDEN','confirmed','resolved','CMS Provider of Services county code','${pos}','POS 2025-Q1','2026-12-13',''),
        ('provider:314005','','provider_file','34001','Atlantic','HAMMONTON','conflicts','resolved','CMS Provider of Services county code','${pos}','POS 2025-Q2','2026-12-13',''),
        ('reporter:cms-cost-report:310014','cms-cost-report:825412','located','34007','Camden','','placed','resolved','Reviewed location record matching the CCN, state, city, street and five-digit ZIP','https://data.nj.gov/resource/mrzk-zrvp.json?facid=NJ10402','310014|NJ|CAMDEN|ONE COOPER PLAZA|08103','2026-12-13','The county cell reads "U.S.A.", a placeholder that names no county; the reviewed location record places the report.'),
        ('reporter:cms-cost-report:310014','cms-cost-report:825412','as_filed',NULL,'','U.S.A.','placeholder','resolved','County cell in the CMS cost report','${cms}','rpt 825412 County','2026-12-13',''),
        ('reporter:cms-cost-report:310014','cms-cost-report:825412','provider_file','34007','Camden','CAMDEN','confirmed','resolved','POS','${pos}','POS 2025-Q1','2026-12-13',''),
        ('reporter:cms-cost-report:314005','cms-cost-report:825601','located','34007','Camden','','placed','resolved','Census geocoder match of the filed street address','https://geocoding.geo.census.gov/geocoder','Winslow township','2026-12-13','POS follows the Hammonton postal city.'),
        ('reporter:cms-cost-report:314005','cms-cost-report:825601','as_filed','34007','Camden','CAMDEN','confirmed','resolved','County cell in the CMS cost report','${cms}','rpt 825601 County','2026-12-13',''),
        ('reporter:cms-cost-report:314005','cms-cost-report:825601','provider_file','34001','Atlantic','HAMMONTON','conflicts','resolved','POS','${pos}','POS 2025-Q2','2026-12-13',''),
        ('reporter:cms-cost-report:399999','cms-cost-report:900001','located','42017','Bucks','','placed','unresolved','Filed county, not confirmed by a second record','${cms}','rpt 900001 County','2026-12-13','The filed county and the CMS Provider of Services county differ.'),
        ('reporter:cms-cost-report:399999','cms-cost-report:900001','as_filed','42017','Bucks','BUCKS','confirmed','unresolved','County cell in the CMS cost report','${cms}','rpt 900001 County','2026-12-13',''),
        ('reporter:cms-cost-report:399999','cms-cost-report:900001','provider_file','42091','Montgomery','NORRISTOWN','conflicts','unresolved','POS','${pos}','POS 2025-Q1','2026-12-13',''),
        ('reporter:irs-990:210634462','irs-990:202503219349324655','mailing',NULL,'','CAMDEN, NJ 08103','unverified','unresolved','Mailing address on the return','https://example.org/990.xml','USAddress','2026-12-13','The mailing county was not verified for this filing period.');
      INSERT INTO hospital_coverage_domains VALUES ('finance','Finance',0);
      INSERT INTO hospital_coverage_sites VALUES ('nj:NJ10402','COOPER UNIVERSITY HOSPITAL','NJ','34007','https://data.nj.gov/resource/mrzk-zrvp.json?facid=NJ10402','1 COOPER PLAZA','CAMDEN','General','08103','hospital','listed',1,'NJ DOH FACID NJ10402','{"finance":{"status":"no_match","matches":[]}}');`);
  }
  const api = (path: string) => serveCommonsApi(new Request(origin + "/api/data/v1" + path), { VALLEY_DATA_DB: db }, origin);
  const page = (query: string) => serveCommonsPage(new Request(origin + "/discover/data?" + query), { VALLEY_DATA_DB: db }, origin);
  return { sql, db, api, page };
}

test("an entity answers with its identifiers, dated links, reports counted once and county decisions", async (t) => {
  const { sql, api } = fixture();
  t.after(() => sql.close());
  const site = await (await api("/institutions?site=nj:NJ10402")).json();
  assert.equal(site.entity.kind, "site");
  assert.deepEqual(site.identifiers.map((i: { namespace: string }) => i.namespace), ["npi", "roster-site"]);
  assert.deepEqual(site.links.map((l: { relationship: string; other_id: string }) => [l.relationship, l.other_id]).sort(),
    [["billing-organization", "reporter:irs-990:210634462"], ["price_file_hosted_by", "price-file-host:www.cooperhealth.org"], ["reporting-facility", "provider:310014"]]);
  // Two Cooper cost reports and one IRS return, each once although two sites share provider 310014.
  assert.equal(site.report_counts.total, 3);
  assert.deepEqual(site.reporters.map((r: { id: string; reports: number; sites: number | null }) => [r.id, r.reports, r.sites]),
    [["reporter:cms-cost-report:310014", 2, 2], ["reporter:irs-990:210634462", 1, null]]);
  assert.equal(site.county_status, "resolved");
  assert.ok(site.related_counties.some((c: { entity_id: string; use: string }) => c.entity_id === "provider:310014" && c.use === "provider_file"));

  const provider = await (await api("/institutions?ccn=310014")).json();
  assert.equal(provider.entity.id, "provider:310014");
  assert.equal(provider.links.filter((l: { direction: string }) => l.direction === "in").length, 3);
  assert.equal(provider.report_counts.total, 2);

  const reporter = await (await api("/institutions?id=reporter:cms-cost-report:399999")).json();
  assert.equal(reporter.county_status, "unresolved");
  assert.equal(reporter.counties.find((c: { use: string }) => c.use === "located").status, "unresolved");
  const filer = await (await api("/institutions?ein=210634462")).json();
  assert.equal(filer.counties[0].decision, "unverified");

  assert.equal((await api("/institutions?ccn=000000")).status, 404);
  assert.equal((await api("/institutions?ccn=12")).status, 400);
  assert.equal((await api("/institutions?ccn=310014&ein=210634462")).status, 400);
  assert.equal((await api("/institutions?kind=hospital")).status, 400);
  assert.equal((await api("/institutions?id=nope")).status, 400);
  // A shared price-file host is a hosting link, never an owner or system entity.
  const host = await (await api("/institutions?id=price-file-host:www.cooperhealth.org")).json();
  assert.equal(host.entity.kind, "price_file_host");
  assert.deepEqual(host.links.map((l: { relationship: string; direction: string }) => [l.relationship, l.direction]), [["price_file_hosted_by", "in"]]);
  assert.equal((await api("/institutions?kind=organization")).status, 400);
  assert.equal((await api("/institutions?id=organization:cooper")).status, 400);
});

test("lists and CSV downloads flag every unresolved county", async (t) => {
  const { sql, api } = fixture();
  t.after(() => sql.close());
  const list = await (await api("/institutions?county_status=unresolved")).json();
  assert.deepEqual(list.entities.map((e: { id: string }) => e.id).sort(), ["reporter:cms-cost-report:399999", "reporter:irs-990:210634462"]);
  const reporters = await (await api("/institutions?kind=financial_reporter")).json();
  assert.equal(reporters.total, 4);
  const csv = await api("/institutions?format=csv&kind=financial_reporter");
  assert.match(csv.headers.get("content-disposition") ?? "", /institution-counties\.csv/);
  const lines = (await csv.text()).trim().split(/\r?\n/);
  assert.equal(lines[0], "entity_id,entity_kind,entity_name,report_id,use,county_fips,county_name,published_value,decision,status,flag,method,evidence_url,evidence_locator,decided,note");
  assert.equal(lines.filter((l) => l.includes(",unresolved,UNRESOLVED,")).length, 4);
  assert.ok(lines.some((l) => l.startsWith("reporter:cms-cost-report:310014,financial_reporter,COOPER UNIVERSITY HOSPITAL,cms-cost-report:825412,as_filed,,,U.S.A.,placeholder,resolved,,")));
  const located = (await (await api("/institutions?format=csv&use=located&county_status=unresolved")).text()).trim().split(/\r?\n/);
  assert.equal(located.length, 2);
});

test("institution list downloads keep filters and exclude mixed reporters from resolved lists", async (t) => {
  const { sql, api } = fixture();
  t.after(() => sql.close());
  const mixed = "reporter:cms-cost-report:399999";
  sql.exec(`UPDATE institution_counties SET status='resolved' WHERE entity_id='${mixed}' AND use='located'`);
  const exported = async (query: string) => {
    const list = await (await api("/institutions?kind=financial_reporter&" + query)).json();
    const url = new URL(list.csv, origin);
    assert.equal(url.pathname, "/api/data/v1/institutions");
    assert.equal(url.searchParams.get("kind"), "financial_reporter");
    for (const [key, value] of new URLSearchParams(query)) assert.equal(url.searchParams.get(key), value);
    const rows = (await (await api("/institutions" + url.search)).text()).trim().split(/\r?\n/).slice(1);
    const ids = list.entities.map((e: { id: string }) => e.id);
    for (const row of rows) assert.ok(ids.includes(row.split(",")[0]), row);
    return rows;
  };
  const unresolved = await exported("county_status=unresolved");
  assert.equal(unresolved.length, 3);
  assert.ok(unresolved.every((row) => row.includes(",unresolved,UNRESOLVED,")));
  assert.equal((await exported("county_status=unresolved&use=mailing")).length, 1);
  const resolved = await exported("county_status=resolved");
  assert.equal(resolved.length, 6);
  assert.ok(resolved.every((row) => !row.startsWith(mixed)));
  const direct = "/institutions?format=csv&kind=financial_reporter&county_status=resolved";
  assert.ok((await (await api(direct)).text()).includes(mixed), "direct CSV still filters individual decisions");
  const mixedRows = (await (await api(direct + "&entity_status=unresolved")).text()).trim().split(/\r?\n/).slice(1);
  assert.equal(mixedRows.length, 1);
  assert.ok(mixedRows[0]!.startsWith(mixed));
  assert.equal((await api(direct + "&entity_status=unknown")).status, 400);
  assert.equal((await api("/institutions?entity_status=resolved")).status, 400);
});

test("the finance comparison and its export flag unresolved and unreviewed counties", async (t) => {
  const { sql, api, page } = fixture();
  t.after(() => sql.close());
  const html = await (await page("view=finances&cms_metric=net-patient-revenue&cms_rows=all")).text();
  const matrix = html.match(/<table class="finance-matrix"[\s\S]*?<\/table>/)![0];
  const row = (name: string) => matrix.match(new RegExp(`<tr[^>]*><th scope="row">${name}[\\s\\S]*?</tr>`))![0];
  assert.match(row("Cooper Norcross University Hospital"), /Filed county “U\.S\.A\.”/);
  assert.match(row("Cooper Norcross University Hospital"), /Reports for sites in Burlington, Camden/);
  assert.match(row("Cooper Norcross University Hospital"), /view=hospital-coverage&amp;site=nj%3ANJ10402#site-checklist">CCN 310014/);
  assert.doesNotMatch(row("Cooper Norcross University Hospital"), /County unresolved/);
  assert.match(row("Ancora Psychiatric Hospital"), /CMS provider file: Atlantic/);
  assert.doesNotMatch(row("Ancora Psychiatric Hospital"), /County unresolved/);
  assert.match(row("UNCONFIRMED HOSPITAL"), /data-county="unresolved"/);
  assert.equal(row("UNCONFIRMED HOSPITAL").match(/County unresolved/g)?.length, 2);
  // A report with no recorded decision is flagged too.
  assert.match(row("UNREVIEWED HOSPITAL"), /County unresolved/);
  assert.match(html, /hospital-finances\?cms_metric=net-patient-revenue&amp;format=csv">CSV/);
  assert.match(html, /County decisions CSV/);

  const exported = await api("/hospital-finances?cms_metric=net-patient-revenue&format=csv");
  assert.match(exported.headers.get("content-disposition") ?? "", /hospital-cost-reports-net-patient-revenue\.csv/);
  const lines = (await exported.text()).trim().split(/\r?\n/);
  assert.match(lines[0]!, /,county_status,county_flag,county_method,/);
  const flagged = lines.filter((l) => l.includes(",unresolved,UNRESOLVED,"));
  assert.deepEqual(flagged.map((l) => l.split(",")[3]).sort(), ["398888", "399999"]);
  assert.ok(lines.some((l) => l.includes("310014") && l.includes(",resolved,,\"Reviewed location record") && l.includes(",U.S.A.,Camden,confirmed,Burlington; Camden,")));
  const body = await (await api("/hospital-finances?cms_metric=net-patient-revenue&cms_county=34007")).json();
  assert.equal(body.facilities, 2);
  assert.equal(body.unresolved_reports, 0);
  assert.equal(body.identity_loaded, true);
  assert.equal((await api("/hospital-finances?cms_metric=bogus")).status, 400);
  assert.equal((await api("/hospital-finances?format=xml")).status, 400);
});

test("without the identity rows the comparison is unchanged and the export says so", async (t) => {
  const { sql, api, page } = fixture(false);
  t.after(() => sql.close());
  const html = await (await page("view=finances&cms_metric=net-patient-revenue")).text();
  assert.doesNotMatch(html, /County unresolved|County decisions CSV/);
  const body = await (await api("/hospital-finances?cms_metric=net-patient-revenue")).json();
  assert.equal(body.identity_loaded, false);
  assert.ok(body.rows.every((r: { county_status: string; county_flag: string }) => r.county_status === "not_loaded" && r.county_flag === ""));
  assert.equal((await api("/institutions?ccn=310014")).status, 503);
});

test("the hospital profile shows identifiers, links and county decisions by use", async (t) => {
  const { sql, page } = fixture();
  t.after(() => sql.close());
  const html = await (await page("view=hospital-coverage&site=nj:NJ10402")).text();
  const section = html.match(/<section class="hospital-identity"[\s\S]*?<\/section>/)![0];
  assert.match(section, /<caption>County by use<\/caption>/);
  assert.match(section, /Located<small>Site address<\/small><\/th>\s*<td>Camden/);
  assert.match(section, /CMS provider file<small>Medicare provider 310014<\/small>/);
  assert.match(section, /As filed<small>Cost report 825412<\/small><\/th>\s*<td>None<small>Published: U\.S\.A\.<\/small>/);
  // "U.S.A." is a placeholder that names no county, not a blank cell.
  assert.match(section, /Published: U\.S\.A\.<\/small><\/td>\s*<td>Placeholder in the source, not a county<\/td>/);
  assert.doesNotMatch(section, /Blank in the source/);
  assert.match(section, /3 financial reports linked, each counted once/);
  assert.match(section, /shared by 2 sites/);
  assert.match(section, /Medicare provider of the site<small>This site →<\/small>/);
  assert.match(section, /Observed 2026-10/);
  assert.match(section, /NPI<\/span> <a href="https:\/\/example.org\/npi"/);
  assert.match(section, /institutions\?site=nj%3ANJ10402/);
  assert.doesNotMatch(section, /<em>|font-style/);
});

test("the API mapping documents every parameter the identity and finance export routes read", async (t) => {
  const { sql, api } = fixture();
  t.after(() => sql.close());
  const mapping = await (await api("/_mapping")).json();
  const read = (file: string, from?: string, to?: string) => {
    let source = readFileSync(file, "utf8");
    if (from) source = source.slice(source.indexOf(from), to ? source.indexOf(to, source.indexOf(from)) : undefined);
    return [...source.matchAll(/\bparams\.get\("([a-z_]+)"\)/g)].map((m) => m[1]!);
  };
  for (const name of read("src/data/commons-hospital-identity.ts")) assert.ok(Object.hasOwn(mapping.institutions.parameters, name), name);
  const finance = [...read("src/data/commons-finance.ts", "function financeParams", "\n}\n"), ...read("src/data/commons-finance.ts", "export async function hospitalFinancesApi", "\n}\n")];
  assert.ok(finance.length >= 3);
  for (const name of finance) assert.ok(Object.hasOwn(mapping.hospital_finances.parameters, name), name);
  const index = await (await api("")).json();
  assert.equal(index.endpoints.institutions, origin + "/api/data/v1/institutions");
  assert.equal(index.endpoints.hospital_finances, origin + "/api/data/v1/hospital-finances");
});

test("the loader's own output answers through the API", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "identity-"));
  const { sql, db } = database();
  t.after(() => { sql.close(); rmSync(dir, { recursive: true, force: true }); });
  execFileSync("python3", ["-B", "ops/commons_identity.py", join(dir, "identity.sql")], { stdio: "ignore" });
  sql.exec(readFileSync(join(dir, "identity.sql"), "utf8"));
  const query = (path: string) => serveCommonsApi(new Request(origin + "/api/data/v1" + path), { VALLEY_DATA_DB: db }, origin);
  const reading = await (await query("/institutions?id=reporter:cms-cost-report:390044")).json();
  assert.ok(reading.counties.filter((c: { use: string }) => c.use === "located").every((c: { county_fips: string; decision: string }) => c.county_fips === "42011" && c.decision === "outside_region"));
  assert.equal(reading.report_counts.in_commons, 0);
  const inspira = await (await query("/institutions?ein=210634484")).json();
  assert.equal(inspira.counties.find((c: { use: string; report_id: string }) => c.use === "mailing" && !c.report_id).county_name, "Cumberland");
  assert.deepEqual(inspira.links.filter((l: { relationship: string }) => l.relationship === "lists_facility_schedule_h").map((l: { other_id: string }) => l.other_id).sort(),
    ["site:nj:NJ310069", "site:nj:historical-inspira-woodbury"]);
  const unresolved = await (await query("/institutions?county_status=unresolved")).json();
  assert.ok(unresolved.entities.every((e: { kind: string }) => e.kind === "financial_reporter"));
});
