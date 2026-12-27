import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { coverageView, researchCoverage } from "../src/data/commons-coverage";
import { observeCommons, serveCommonsApi, serveCommonsPage, type CommonsDb } from "../src/data/commons";
import { history } from "../src/data/coverage-history";
import { geographicFrame } from "../src/data/coverage-geography";
import { pageSize, selection, summarize } from "../src/data/coverage-model";
import geography from "../scripts/regional-data/coverage/geography.json" with { type: "json" };

const origin = "https://thevalleydesk.org";
function fixture(t: test.TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of readdirSync("migrations-data").filter(f => f.endsWith(".sql")).sort()) {
    db.exec(readFileSync("migrations-data/" + file, "utf8"));
  }
  const d1 = { prepare(sql: string) {
    const all = async (...values: string[]) => ({ results: db.prepare(sql).all(...values) });
    return { all, bind: (...values: string[]) => ({ all: () => all(...values) }) };
  } } as CommonsDb;
  const env = { VALLEY_DATA_DB: d1 };
  const api = (q: string, method = "GET") => serveCommonsApi(new Request(origin + "/api/data/v1/coverage?" + q, { method }), env, origin);
  const page = (q: string) => serveCommonsPage(new Request(origin + "/discover/data?view=coverage&" + q), env, origin);
  const lookup = (q: string) => researchCoverage(d1, new URLSearchParams(q));
  function measure(id: string, level = "tract") {
    const dataset = "regional:" + id.split("/")[0];
    db.prepare("INSERT OR IGNORE INTO datasets VALUES(?,?,'Publisher','https://example.org',NULL,'Citation','Notice','observations','2026-01-01',NULL,1,'revision')").run(dataset,dataset);
    db.prepare("INSERT OR IGNORE INTO measures VALUES(?,?,?,'estimate','Health','value',?,NULL,NULL,1)").run(id,dataset,id,JSON.stringify([level]));
  }
  function point(id: string, geo: string, value: number | null, period = "2020-2024", suppressed = 0, other = "") {
    const [type, code] = geo.split(":");
    measure(id,type);
    db.prepare("INSERT OR IGNORE INTO geographies VALUES(?,?,?,?,?)").run(geo,type,code,code,code.slice(0,5));
    db.prepare("INSERT INTO observations(measure_id,geo_id,period,value,suppressed,other,county_fips) VALUES(?,?,?,?,?,?,?)")
      .run(id,geo,period,value,suppressed,other,code.slice(0,5));
  }
  return { db, d1, api, page, lookup, measure, point };
}

const base = "acs-2024-poverty/b17001-001", below = "acs-2024-poverty/b17001-002";
const tract = "tract:42101000101", other = "tract:42101000102";

test("coverage opens across all topics and preserves the hospital filter and audit routes", async t => {
  const { db, page } = fixture(t);
  db.prepare("INSERT INTO code_meaning_release VALUES (1,4,'test','2026-12-21',?)")
    .run(JSON.stringify({ counts: {code_meanings: 77026, drug_price_drugs: 648} }));
  const html = await (await page("")).text();
  assert.match(html, /<h1>Data coverage<\/h1>/);
  assert.match(html, /77,026 billing codes, including 648/);
  assert.match(await (await page("utm_source=reader&gclid=sample&fbclid=a&msclkid=b&utm_id=c&UTM_SOURCE=d")).text(), /<h1>Data coverage<\/h1>/);
  assert.match(await (await page("utm_medium=email&unit=hospital")).text(), /id="cv-controls"/);
  for (const unit of ["county","hospital","organization","institution","municipality","tract","other","service"])
    assert.ok(html.includes("unit=" + unit), unit);
  assert.ok(html.includes("list=service-sites"));
  assert.match(html, /view=records/);
  assert.doesNotMatch(html, /All tools|NaN|Infinity/);
  assert.match(await (await page("unit=hospital")).text(), /id="cv-controls"/);
});

test("a long-expired coverage page offers a direct route back to real data", async t => {
  const { page, point } = fixture(t);
  point(base, "municipality:3400506670", 100);
  const read = async (q: string) => (await page(q)).text();
  const near = await read("unit=county&page=100000");
  assert.match(near, /href="[^"]*unit=county#locations">First page/);
  assert.doesNotMatch(near, /page=99999|>Page CSV<|>JSON</);
  const many = await read("unit=municipality&county=34005&page=100000");
  assert.match(many, /No matching entries on this page/);
  assert.match(many, /href="[^"]*unit=municipality&amp;county=34005&amp;page=4#locations">Last page/);
  assert.match(many, /scope=all">All 40 CSV/);
  assert.doesNotMatch(many, /page=99999|>Page CSV<|>JSON</);
  const last = await read("unit=municipality&county=34005&page=4");
  assert.match(last, /37–40 of 40 results/);
  assert.match(last, /page=3#locations">← Previous/);
  assert.match(last, />Page CSV</);
});

test("fixed denominators retain areas with no data and keep two Bordentowns distinct", async t => {
  const { lookup, point } = fixture(t);
  point(base,"municipality:3400506670",100);
  point(below,"municipality:3400506670",0);
  const data = await lookup("unit=municipality&q=Bordentown&question=poverty_positive_base");
  assert.equal(data.summary.total,351);
  assert.equal(data.total,2);
  assert.equal(data.counties[0].total,40);
  assert.equal(data.rows[0].name,"Bordentown city");
  assert.equal(data.rows[0].evidence[1].result,"Reported zero");
  assert.equal(data.rows[0].evidence[2].value,0);
  assert.equal(data.rows[1].name,"Bordentown township");
  assert.equal(data.rows[1].result,"Rate unavailable");
  assert.equal((await lookup("unit=county")).summary.total,9);
  assert.equal((await lookup("unit=tract")).summary.total,1449);
});

test("explain reference-only municipalities and link to a separate survey year", async t => {
  const {page} = fixture(t);
  const towns = await (await page("unit=municipality&county=34005")).text();
  assert.match(towns, /40 county subdivisions/);
  assert.match(towns, /Reference only/);
  assert.doesNotMatch(towns, /Collection priorities|Review 40 gaps|0 of 6 totals|leave the county totals unchanged/);
  const poverty = await (await page("unit=municipality&county=42101&question=poverty_positive_base")).text();
  assert.match(poverty, /1 county subdivision\. /);
  assert.match(poverty, /unit=tract[^"]*question=poverty_positive_base[^"]*">Check the poverty rate by census tract/);
  const survey = await (await page("unit=tract&question=diabetes_2023&county=42101")).text();
  assert.match(survey, /county=42101&amp;question=diabetes_2022[^"]*">Check the 2022 survey/);
});

test("one-year ACS evidence stays distinct from five-year coverage for the same end year", async t => {
  const { page, api, point, lookup } = fixture(t);
  const city = "municipality:3400506670";
  point(base,city,13,"2024");
  point(base,city,17,"2020-2024");
  point(base,city,15,"2015-2019");
  const q = "unit=municipality&question=measure:" + base + "&county=34005";
  const annual = await lookup(q);
  assert.equal(annual.filters.period, "2024");
  assert.equal(annual.rows.find(r => r.id === city)!.evidence[0].value, 13);
  const html = await (await page(q)).text();
  assert.match(html, /2024 · ACS one-year estimate/);
  assert.match(html, /2020–2024 under <a href="#cv-period">Period/);
  assert.match(html, /<select id="cv-period" name="period">[^]*?<option value="2024" selected/);
  for (const [period, scope] of [["2024", "one-year"], ["2020-2024", "five-year"], ["2015-2019", "five-year"]]) {
    const query = q + "&period=" + period;
    for (const format of ["json", "csv"]) {
      const response = await api(query + "&format=" + format);
      assert.equal(response.status, 200);
      assert.ok((await response.text()).includes("ACS " + scope + " estimate"));
    }
    const result = await lookup(query);
    assert.equal(result.filters.period, period);
    assert.ok(result.rows.every(r => r.evidence[0].scope === "ACS " + scope + " estimate"));
  }
  const five = await (await page(q + "&period=2020-2024")).text();
  assert.match(five, /2020-2024 · ACS five-year estimate/);
  assert.doesNotMatch(five, /href="#cv-period"/);
  assert.equal((await lookup(q + "&period=2020-2024")).rows.find(r => r.id === city)!.evidence[0].value, 17);
});

test("poverty rates require both same-period counts, a positive base and consistent values", async t => {
  const { lookup, point, db } = fixture(t);
  point(base,tract,0);
  point(below,tract,0);
  point(base,other,10);
  point(below,other,11);
  const q = "unit=tract&question=poverty_positive_base&county=Philadelphia";
  const data = await lookup(q);
  assert.deepEqual(data.summary,{ county:"42101", total:408, found:0 });
  assert.match(data.rows[0].result,/zero base/);
  assert.match(data.rows[1].result,/Inconsistent/);
  db.prepare("UPDATE observations SET value=5,period='2019-2023' WHERE geo_id=? AND measure_id=?").run(other,below);
  assert.equal((await lookup(q)).summary.found,0);
  db.prepare("UPDATE observations SET period='2020-2024' WHERE geo_id=? AND measure_id=?").run(other,below);
  const updated = await lookup(q + "&show=found");
  assert.equal(updated.total,1);
  assert.equal(updated.rows[0].result,"50% calculated");
  assert.equal(updated.summary.total,408);
});

test("later survey gaps never borrow an older survey or a different tract vintage", async t => {
  const { point, measure, lookup, page } = fixture(t);
  point("cdc-ai6z-tcin/diabetes-crdprv",tract,0,"2022");
  measure("cdc-cwsq-ngmh/diabetes-crdprv");
  point("cdc-cwsq-ngmh/diabetes-crdprv","tract:42101000100",5,"2023");
  const q = "unit=tract&question=diabetes_2023&county=42101";
  const data = await lookup(q);
  assert.equal(data.summary.found,0);
  assert.equal(data.rows[0].evidence[0].result,"Reported zero");
  assert.match(data.rows[0].result,/unavailable/);
  const html = (await (await page(q)).text()).replaceAll("&amp;", "&");
  assert.ok(html.includes(data.rows[0].evidence[0].href!), "the reported zero remains inspectable");
  assert.ok(!html.includes(data.rows[0].evidence[1].href!));
  assert.match(html, /PA survey unavailable/);
  const earlier = await lookup(q + "&q=42101000100");
  assert.match(earlier.outside!, /outside the 2024/);
  assert.equal(earlier.history![0].first,"2023");
  assert.equal(earlier.total,0);
});

function coverageRequest(html: string, level: string) {
  const form = html.match(/<div class="measure-checks">[^<]*<form method="get" action="\/discover\/data">(.*?)<\/form>/)![1]!;
  assert.ok(form.includes('aria-label="Check research coverage by ' + level + '"'));
  const query = new URLSearchParams();
  for (const match of form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) query.append(match[1]!, match[2]!);
  return query;
}

test("requesting a coverage check preserves its shareable filter and source links without JavaScript", async t => {
  const { d1, point } = fixture(t);
  point("survey/health", tract, 7, "2022");
  const env = { VALLEY_DATA_DB: d1 };
  const get = (query: string) => serveCommonsPage(new Request(origin + "/discover/data?" + query), env, origin);
  const page = await get("measure=survey%2Fhealth&geo_id=" + tract + "&period=2022&county=42101");
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.doesNotMatch(html, /href="[^"]*question=measure%3A/);
  assert.match(html, /href="\/discover\/data\?view=coverage"/);
  assert.match(html, /href="[^"]*\/api\/data\/v1\/observations\?/);
  assert.match(html, /href="[^"]*\/api\/data\/v1\/provenance\?/);
  const query = coverageRequest(html, "census tract");
  assert.deepEqual(Object.fromEntries(query), { view: "coverage", unit: "tract", question: "measure:survey/health",
    id: tract, county: "Philadelphia", period: "2022" });
  const coverage = await get(query.toString());
  assert.equal(coverage.status, 200);
  assert.match(await coverage.text(), /Evidence inventory/);
});

test("custom measures protect suppressed, missing, multiple and interval-only values", async t => {
  const { lookup, point, db, page, api } = fixture(t);
  point("survey/health",tract,999,"2021",1);
  point("survey/health",other,null,"2021");
  db.prepare("UPDATE observations SET low=2,high=5 WHERE geo_id=?").run(other);
  point("survey/health",tract,7,"2022",0,"a");
  point("survey/health",tract,9,"2022",0,"b");
  point("survey/health",other,0,"2022");
  db.prepare("UPDATE observations SET age='18-24' WHERE geo_id=? AND period='2022'").run(other);
  const q = "unit=tract&question=measure:survey/health&county=42101";
  const data = await lookup(q + "&period=2021");
  assert.equal(data.rows[0].result,"Suppressed");
  assert.equal(data.rows[0].evidence[0].value,undefined);
  assert.equal(data.rows[1].result,"Bounds only");
  assert.equal(data.rows[2].result,"No observation");
  const html = (await (await page(q + "&period=2021")).text()).replaceAll("&amp;", "&");
  const absent = data.rows[2].evidence[0].href!;
  assert.ok(absent && !html.includes(absent));
  assert.match(html, /No observation/);
  assert.match(html, /We have no row for this place and period/);
  assert.match(html, /Inspect source history/);
  for (const row of data.rows.slice(0, 2)) assert.ok(html.includes(row.evidence[0].href!));
  for (const format of ["json", "csv"]) {
    const exported = await (await api(q + "&period=2021&format=" + format)).text();
    assert.ok(exported.includes(absent));
  }
  const groups = await lookup(q);
  const shown = (await (await page(q)).text()).replaceAll("&amp;", "&");
  for (const row of groups.rows.slice(0, 2)) assert.ok(shown.includes(row.evidence[0].href!));
  assert.match((await lookup(q)).rows[0].result,/Multiple/);
  assert.match((await lookup(q)).rows[1].result,/Subgroup/);
  assert.equal((await lookup(q)).summary.found,0);
  assert.equal((await lookup("unit=tract&find=health")).suggestions![0].id,"survey/health");
  assert.equal((await lookup("unit=tract&find=What+is+the+health+of+my+area")).suggestions![0].id,"survey/health");
  assert.equal((await lookup("unit=municipality&find=health")).suggestions!.length,0);
  db.exec("INSERT INTO commons_sources VALUES ('test','survey','P','Title','https://example.org','https://example.org',NULL,'2026','r1',4,0)");
  await assert.rejects(lookup(q), /unavailable/);
  assert.equal((await lookup("unit=tract&find=health")).suggestions!.length,0);
});

test("tract formatting follows pagination while totals and evidence match the full export", async t => {
  const { d1, db, point, lookup } = fixture(t);
  const codes = geography.tracts.slice(0, pageSize + 5);
  const id = "survey/health", query = "unit=tract&question=measure:" + id;
  codes.forEach((code, i) => point(id, "tract:" + code, i === pageSize ? 0 : i + 1, "2021", Number(i === pageSize + 1)));
  point(id, "tract:" + codes[pageSize + 2], 99, "2021", 0, "subgroup");
  const all = await researchCoverage(d1, new URLSearchParams(query), {}, true);
  const second = await lookup(query + "&page=2");
  assert.deepEqual(second.rows, all.rows.slice(pageSize, 2 * pageSize));
  assert.deepEqual(second.rows.slice(0, 3).map(r => r.result), ["Reported zero", "Suppressed", "Multiple rows · choose a stratum"]);
  assert.equal(second.rows[1].evidence[0].value, undefined);
  assert.equal(second.summary.found, codes.length - 2);
  assert.deepEqual(second.summary, all.summary);
  assert.deepEqual(second.counties, all.counties);
  assert.deepEqual(second.priorities, all.priorities);
  assert.deepEqual((await lookup(query + "&q=" + codes[pageSize])).rows, [second.rows[0]]);
  assert.deepEqual((await lookup(query + "&show=one")).rows, all.rows.filter(r => r.missing.length === 1).slice(0, pageSize));
  const s = selection(new URLSearchParams(query));
  const frame = await geographicFrame(d1, s);
  const details = frame.details;
  assert.ok(details);
  let calls = 0;
  frame.details = row => { calls++; return details(row); };
  const first = summarize(frame, s);
  assert.equal("details" in first, false);
  assert.equal(calls, pageSize);
  assert.equal(summarize(frame, { ...s, page: 10000 }).rows.length, 0);
  assert.equal(calls, pageSize);
  db.exec("INSERT INTO commons_sources VALUES ('test','survey','P','Title','https://example.org','https://example.org',NULL,'2026','r1',4,0)");
  await assert.rejects(lookup(query + "&page=2"), /unavailable/);
});

test("a custom measure reads its observations once and still offers undated periods", async t => {
  const { d1, point, db } = fixture(t);
  point("survey/health",tract,4,"2021");
  point("survey/health",tract,5,"2022");
  point("survey/health",other,6,"");
  db.exec("UPDATE measures SET period_start='2021',period_end='2022',n=3");
  const queries: string[] = [];
  const counted = { prepare(sql: string) { queries.push(sql); return d1.prepare(sql); } } as CommonsDb;
  const lookup = (q: string) => researchCoverage(counted, new URLSearchParams("unit=tract&county=42101&question=measure:survey/health" + q));
  const latest = await lookup("");
  assert.deepEqual(latest.periods,["2022","2021",""]);
  assert.equal(latest.filters.period,"2022");
  assert.equal(latest.rows[0].evidence[0].value,5);
  assert.equal(latest.summary.found,1);
  const reads = queries.filter(sql => /FROM observations/.test(sql));
  assert.equal(reads.length,1);
  assert.doesNotMatch(reads[0]!,/JOIN/);
  // A measure too large to hold in memory lists its periods first and gives the same answer.
  db.exec("UPDATE measures SET n=1000000");
  queries.length = 0;
  assert.deepEqual(await lookup(""),latest);
  assert.equal(queries.filter(sql => /FROM observations/.test(sql)).length,2);
  assert.equal((await lookup("&period=2021")).rows[0].evidence[0].value,4);
  await assert.rejects(lookup("&period=1999"),/Unknown measure period/);
});

test("geographic coverage reads units and source details once, even for two counts from one dataset", async t => {
  const { d1, point } = fixture(t);
  point(base, tract, 10);
  point(below, tract, 6);
  const queries: string[] = [];
  const counted: CommonsDb = { prepare(sql) { queries.push(sql); return d1.prepare(sql); } };
  const result = await researchCoverage(counted,
    new URLSearchParams("unit=tract&question=poverty_positive_base&show=found"));
  assert.equal(queries.length, 2, "one observation read and one metadata read");
  assert.equal(result.rows[0]!.result, "60% calculated");
  assert.deepEqual(result.sources?.map(source => source.id), ["regional:acs-2024-poverty"]);
  assert.ok(!("measure_id" in result.sources![0]!) && !("measure_unit" in result.sources![0]!));
});

test("a custom series withdrawn during the request does not return an earlier title or period list", async t => {
  const { db, d1, point } = fixture(t);
  point("survey/health", tract, 7, "2024");
  db.exec("UPDATE datasets SET title='Withdrawn title'");
  let observed = false, withdrawn = false;
  const changing: CommonsDb = { prepare(sql) {
    if (observed && !withdrawn && sql.includes("datasets")) {
      db.exec("INSERT INTO commons_sources VALUES ('test','survey','P','Title','u','u',NULL,'2026','r1',1,0)");
      withdrawn = true;
    }
    if (sql.includes("FROM observations")) observed = true;
    return d1.prepare(sql);
  } };
  const request = new Request(origin + "/api/data/v1/coverage?unit=tract&question=measure:survey/health");
  const response = await serveCommonsApi(request, { VALLEY_DATA_DB: changing }, origin);
  assert.ok(withdrawn);
  assert.equal(response.status, 400);
  const body = await response.text();
  assert.match(body, /Measure unavailable/);
  assert.doesNotMatch(body, /Withdrawn title|2024/);
});

test("profiles prioritize sole gaps and immediately withdraw hidden links and history", async t => {
  const { db, lookup, page } = fixture(t);
  db.exec(`INSERT INTO commons_sources VALUES ('review','scores','A','A','https://example.org','https://example.org',NULL,'2026','r1',1,1);
    INSERT INTO hospital_coverage_sources VALUES ('scores','review','Scores','https://example.org');
    INSERT INTO commons_records VALUES('1','review','scores','facility:390174','hospital','score','2021','2022','42101','reported','score','https://example.org','page','{}');`);
  const domains = ["finance","quality","prices","capacity"];
  const match = { status: "matched", matches: [{ source_id: "scores", subject_id: "facility:390174", scope:"provider", availability:"values" }] };
  const gap = { status: "lookup_only", matches: [] };
  domains.forEach((d,i) => db.prepare("INSERT INTO hospital_coverage_domains VALUES(?,?,?)").run(d,d,i));
  for (let n = 0; n < 4; n++) {
    const cells = Object.fromEntries(domains.map((d,i) => [d, i < n ? gap : match]));
    db.prepare("INSERT INTO hospital_coverage_sites VALUES(?,?,'PA','42101','https://example.org',NULL,'Town',NULL,NULL,'site','active',?,'page',?)")
      .run("pa:"+n,"Site "+n,Number(n<3),JSON.stringify(cells));
  }
  const data = await lookup("unit=hospital&show=one");
  assert.deepEqual(data.summary,{ county:"",total:3,found:1 });
  assert.equal(data.total,1);
  assert.deepEqual(data.priorities[0],{need:"finance",gaps:2,sole_gap:1});
  const custom = await lookup("unit=hospital&require=quality&require=capacity");
  assert.equal(custom.question.id,"domains:quality,capacity");
  assert.equal(custom.summary.found,2);
  assert.deepEqual(custom.priorities,[{need:"quality",gaps:1,sole_gap:1}]);
  assert.equal((await lookup("question=domains:quality,capacity")).summary.found,2);
  const byName = await lookup("apply=domains&question=four_domains&require=quality&require=capacity&q=site+1");
  assert.deepEqual(byName.rows.map(r => r.id),["pa:1"]);
  assert.equal(byName.summary.found,2);
  assert.equal((await lookup("apply=question&question=four_domains&require=quality&require=capacity")).summary.found,1);
  await assert.rejects(lookup("require=unreviewed"), /distinct domains/);
  await assert.rejects(lookup("question=domains:finance,finance"), /distinct domains/);
  assert.equal((await lookup("unit=other")).summary.total,1);
  db.exec(`INSERT INTO commons_sources VALUES ('unrelated','scores','B','B','https://example.org','https://example.org',NULL,'2026','r2',1,1);
    INSERT INTO commons_records VALUES('2','unrelated','scores','facility:390174','hospital','score','2019','2020','42101','reported','score','https://example.org','page','{}');`);
  assert.equal((await lookup("id=pa:0")).history!.length,1);
  db.exec("UPDATE commons_sources SET active=0");
  const hidden = await lookup("id=pa:0");
  assert.equal(hidden.summary.found,0);
  assert.deepEqual(hidden.history,[]);
  assert.equal((await lookup("q=390174")).total,0);
  assert.doesNotMatch(await (await page("id=pa:0")).text(),/390174|Scores/);
});

test("measure requests preserve geographic IDs, source-scale values and comparable displayed bounds", async t => {
  const { lookup, point, db, d1 } = fixture(t);
  const id = "county-health-rankings-2025/v060";
  point(id,"county:34007",0.101,"2025");
  db.exec("UPDATE measures SET unit=''; UPDATE observations SET low=0.088,high=0.115");
  const request = new Request(origin + "/discover/data?measure=" + id + "&geo_id=county:34007&period=2025");
  const body = await (await serveCommonsPage(request, { VALLEY_DATA_DB:d1 }, origin)).text();
  const data = await lookup(coverageRequest(body, "county").toString());
  assert.equal(data.filters.id,"county:34007");
  assert.equal(data.total,1);
  assert.equal(data.rows[0].evidence[0].value,0.101);
  assert.equal(data.rows[0].result,"10.1%");
  assert.equal(data.rows[0].evidence[0].interval,"Source bounds 8.8% to 11.5%");
});

test("organization evidence follows its source, identity and county without name matches", async t => {
  const { db, lookup } = fixture(t);
  db.exec(`INSERT INTO commons_sources VALUES ('institutions','schools','A','Title','https://example.org','https://example.org',NULL,'2026','r1',3,1)`);
  for (const [n,county,status] of [["1","42101","reported"],["2","34007","unavailable"],["3",null,"suppressed"]]) {
    db.prepare(`INSERT INTO commons_records VALUES(?,'institutions','schools',?,'institution','registration','2020','2021',?,?,'ref','https://example.org','page','{"name":"Example University"}')`)
      .run(n,"school:"+n,county,status);
  }
  assert.equal((await lookup("unit=organization&q=university")).total,3);
  const area = await lookup("unit=organization&county=Camden");
  assert.equal(area.total,1);
  assert.equal(area.rows[0].found,false);
  assert.equal(area.rows[0].id,"school:2");
  db.exec(`INSERT INTO commons_sources VALUES ('county-only','counties','C','County','https://example.org','https://example.org',NULL,'2026','r1',1,1);
    INSERT INTO commons_records VALUES('4','county-only','counties','county:34007','county','total','2021','2021','34007','reported','row','https://example.org','page','{}');
    INSERT INTO commons_sources VALUES ('facilities','clinics','C','Facilities','https://example.org','https://example.org',NULL,'2026','r1',1,1);
    INSERT INTO commons_records VALUES('5','facilities','clinics','clinic:1','facility','list','2021','2021','34007','reported','row','https://example.org','page','{}');`);
  const eligible = await lookup("unit=organization&question=institutions");
  assert.equal(eligible.total,3);
  assert.equal(eligible.questions.some(q => q.id === "county-only"),false);
  db.exec("UPDATE commons_records SET subject_id='school:1' WHERE id='3'");
  const unassigned = await lookup("unit=organization&county=unassigned&id=school:1");
  assert.equal(unassigned.total,1);
  assert.equal(unassigned.history![0].total,1);
  assert.equal(unassigned.history![0].suppressed,1);
  assert.equal(unassigned.history![0].reported,0);
  db.exec("UPDATE commons_sources SET active=0");
  assert.equal((await lookup("unit=organization")).total,0);
});

test("organization category seeks match the pre-index query across source changes", async t => {
  const { db, lookup, api } = fixture(t);
  db.exec(`INSERT INTO commons_sources VALUES
    ('interest','first','P','First','https://example.org','https://example.org',NULL,'2026','r1',4,1),
    ('interest','second','P','Second','https://example.org','https://example.org',NULL,'2026','r1',1,1),
    ('hidden','second','P','Hidden','https://example.org','https://example.org',NULL,'2026','r1',1,0)`);
  const add = db.prepare(`INSERT INTO commons_records VALUES
    (?,?,?,?,?,'registration','2020','2021',?,?,'ref','https://example.org','page','{"name":"Example"}')`);
  add.run("excluded","interest","first","bond:1","bond-issue","","reported");
  add.run("clinic","interest","first","clinic:1","facility","34007","reported");
  add.run("school","interest","first","school:1","institution",null,"reported");
  add.run("clinic-copy","interest","first","clinic:1","facility","34007","unavailable");
  add.run("school-other","interest","second","school:2","institution","42101","suppressed");
  add.run("hidden","hidden","second","site:1","property","34007","reported");

  const selected = "unit=organization&question=interest";
  const scenarios = ["unit=organization", selected, selected + "&county=unassigned",
    "unit=organization&county=34007&q=Example&show=found"];
  const results = await Promise.all(scenarios.map(lookup));
  const csv = await (await api(selected + "&format=csv")).text();
  assert.equal(results[1].total,3);
  assert.deepEqual(results[0].questions.map(q => q.id),["reported","interest"]);
  db.exec("DROP INDEX commons_records_source_kind");
  assert.deepEqual(await Promise.all(scenarios.map(lookup)),results);
  assert.equal(await (await api(selected + "&format=csv")).text(),csv);
  db.exec(readFileSync("migrations-data/0014_organization_source_kinds.sql", "utf8"));
  db.exec("UPDATE commons_sources SET active=0 WHERE track='interest' AND source_id='first'");
  assert.equal((await lookup(selected)).total,1);
  db.exec("UPDATE commons_sources SET active=0 WHERE track='interest'");
  assert.deepEqual((await lookup("unit=organization")).questions.map(q => q.id),["reported"]);
});

test("filings retain the source county, including unassigned amounts, through history and download", async t => {
  const { db, point, lookup, d1 } = fixture(t);
  const subject = "filing-organization:221773439";
  for (const [i, county] of ["", "34007", "42101", ""].entries()) {
    point("irs-990-hospital-filings/amount", subject, i, String(2020 + i));
    db.prepare("UPDATE observations SET county_fips=? WHERE period=?").run(county, String(2020 + i));
  }
  db.prepare("UPDATE geographies SET county_fips='42101' WHERE id=?").run(subject);
  assert.equal((await lookup("unit=organization")).total, 3);
  for (const [county, n] of [["unassigned",2], ["Camden",1], ["Philadelphia",1]] as const) {
    const data = await lookup("unit=organization&id=" + subject + "&county=" + county);
    assert.equal(data.total, 1);
    assert.equal(data.rows[0].result, n + " reported");
    const series = data.history![0];
    assert.equal(series.reported, n);
    const response = await serveCommonsApi(new Request(origin + series.href), { VALLEY_DATA_DB: d1 }, origin);
    const result = await response.json() as {total:number; observations: {county:string|null}[]};
    assert.equal(result.total, n);
    assert.ok(result.observations.every(o => o.county === (county === "unassigned" ? null : county)));
  }
});

test("the optional coordinate gap index preserves full county totals and can be removed", async t => {
  const { db, d1, lookup } = fixture(t);
  db.exec(`INSERT INTO datasets VALUES('regional:gaps','Sites','P','url',NULL,'C','N','places','2026',NULL,104,'v1');
    INSERT INTO places(dataset_id,id,name,county_fips,lat,lon,attributes) VALUES
      ('regional:gaps','3','Clinic','34007',NULL,NULL,'{}'),
      ('regional:gaps','2','Clinic','34007',0,NULL,'{}'),
      ('regional:gaps','1','Clinic','34007',NULL,0,'{}'),
      ('regional:gaps','4','Clinic','42101',NULL,NULL,'{}');
    WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<100)
    INSERT INTO places(dataset_id,id,name,county_fips,lat,lon,attributes)
      SELECT 'regional:gaps','x'||i,'Clinic','34007',0,0,'{}' FROM ids`);
  const prepare = d1.prepare;
  const reads: string[] = [];
  d1.prepare = sql => { if (sql.includes("FROM places p")) reads.push(sql); return prepare(sql); };
  const selection = "unit=service&county=Camden&show=gaps";
  const initial = await lookup(selection);
  assert.deepEqual(initial.summary, { county:"34007", total:103, found:100 });
  assert.equal(initial.total, 3);
  assert.deepEqual(initial.rows.map(r => r.id), ["regional:gaps/1", "regional:gaps/2", "regional:gaps/3"]);
  const plan = (text: string, ...args: (string | number)[]) =>
    db.prepare("EXPLAIN QUERY PLAN " + reads.find(sql => sql.includes(text))!)
      .all('["regional:gaps"]', ...args).map(row => row.detail).join("\n");
  assert.match(plan("ORDER BY p.dataset_id", "34007", 12, 0), /places_coordinate_gaps.*county_fips/);
  assert.match(plan("SELECT count(*) AS n", "34007"), /places_coordinate_gaps.*county_fips/);
  assert.doesNotMatch(plan("GROUP BY p.dataset_id"), /places_coordinate_gaps/);
  assert.ok(reads.every(sql => !/INDEXED BY places_coordinate_gaps/i.test(sql)));
  db.exec("DROP INDEX places_coordinate_gaps");
  assert.deepEqual(await lookup(selection), initial);
  db.exec(readFileSync("migrations-data/0022_place_coordinate_gaps.sql", "utf8"));
  assert.deepEqual(await lookup(selection), initial);
  db.exec("UPDATE places SET lat=0 WHERE id='1'");
  assert.equal((await lookup(selection)).total, 2);
  db.exec("UPDATE places SET lon=NULL WHERE id='x1'");
  assert.equal((await lookup(selection)).total, 3);
  db.exec("DELETE FROM places WHERE id='x1'");
  assert.equal((await lookup(selection)).total, 2);
});

test("service lists use their own keys and retain gaps independently of text filters", async t => {
  const { db, lookup } = fixture(t);
  db.exec(`INSERT INTO datasets VALUES('regional:sites','Sites','P','https://example.org',NULL,'Citation','Notice','places','2026',NULL,2,'r1');
    INSERT INTO places VALUES('regional:sites','1','Clinic','Care','Main','York','1','42101',40,-75,'','{}'),
      ('regional:sites','2','Clinic','Care','','York','2','42101',NULL,NULL,'','{}');`);
  const data = await lookup("unit=service&show=gaps&q=clinic");
  assert.equal(data.total,1);
  assert.equal(data.summary.total,2);
  assert.equal(data.rows[0].id,"regional:sites/2");
  assert.match(data.rows[0].href!,/places/);
  assert.deepEqual(data.priorities, [{need:"Mapped coordinates",gaps:1,sole_gap:1}]);
  assert.deepEqual((await lookup("unit=service&page=2")).priorities, data.priorities);
});

test("service pages seek in list order and county coordinate gaps stay in their county", async t => {
  const { db, d1, lookup } = fixture(t);
  for (const id of ["regional:z", "regional:a"]) {
    db.prepare("INSERT INTO datasets VALUES(?,?,'P','url',NULL,'Citation','Notice','places','2026',NULL,8,'r1')").run(id,id);
    const add = db.prepare("INSERT INTO places(dataset_id,id,name,county_fips,attributes) VALUES(?,?,'Clinic',?,'{}')");
    for (let i = 8; i > 0; i--) add.run(id,String(i),i % 2 ? "34007" : "42101");
  }
  const prepare = d1.prepare;
  let pageSql = "";
  d1.prepare = sql => {
    if (sql.includes("ORDER BY p.dataset_id,p.name,p.id")) pageSql = sql;
    return prepare(sql);
  };
  const plan = (...filters: string[]) => db.prepare("EXPLAIN QUERY PLAN " + pageSql)
    .all('["regional:z","regional:a"]', ...filters, 12, 0).map(row => row.detail).join("\n");
  const next = await lookup("unit=service&page=2");
  assert.deepEqual(next.rows.map(r => r.id), ["regional:z/5", "regional:z/6", "regional:z/7", "regional:z/8"]);
  assert.match(plan(), /places_name/);
  assert.doesNotMatch(plan(), /SCAN d\b/);
  assert.doesNotMatch(plan(), /TEMP B-TREE FOR ORDER BY/);
  const gaps = await lookup("unit=service&county=Camden&show=gaps");
  assert.equal(gaps.total, 8);
  assert.ok(gaps.rows.every(r => r.county === "34007"));
  assert.doesNotMatch(plan("34007"), /SCAN p\b/);
});

test("service coverage separates site lists from environmental records without hiding either", async t => {
  const {db, lookup, page} = fixture(t);
  for (const id of ["regional:nj-naloxone365", "regional:hrsa-health-center-sites", "regional:pa-water-quality-samples"]) {
    db.prepare("INSERT INTO datasets VALUES(?,?,'P','url',NULL,'Cite','Notice','places','2026',NULL,1,'r1')").run(id,id);
    db.prepare("INSERT INTO places VALUES(?,'1','Test','Cat','Main','Town','1',?,?,?, '', '{}')")
      .run(id,id.includes("water") ? "42101" : "34007", id.includes("naloxone") ? null : 40, -75);
  }
  const query = "unit=service&list=service-sites";
  const data = await lookup(query + "&show=gaps&county=Camden");
  assert.deepEqual(data.summary, {county:"34007",total:2,found:1});
  assert.equal(data.total,1);
  assert.equal(data.listCounts?.length,2);
  assert.equal(data.sources?.length,2);
  assert.equal(data.lists?.length,3);
  assert.equal((await lookup("unit=service")).summary.total,3);
  assert.equal((await lookup("unit=service&list=regional:pa-water-quality-samples")).summary.total,1);
  assert.equal((await lookup(query + "&county=Philadelphia")).summary.total,0);
  const markup = await (await page(query)).text();
  assert.match(markup,/Mapped coordinates by source list/);
  assert.match(markup,/1 of 2 has coordinates/);
  assert.doesNotMatch(markup,/1 of 1 gaps/);
  assert.match(markup,/Review 1 missing entry for New Jersey Naloxone365/);
  assert.match(markup,/All place records/);
  assert.match(await (await page("unit=service")).text(),/Delaware Valley · Place records/);
  await assert.rejects(lookup("unit=service&list=invalid"), /Unknown place list/);
});

test("exact return history does not expand a campus relationship to every year under an EIN", async t => {
  const { d1, point } = fixture(t);
  const source = "regional:irs-990-hospital-filings";
  const id = "irs-990-hospital-filings/revenue";
  point(id,"filing-organization:210634462",20,"2010-01-01/2010-12-31",0,"201113149349300141");
  point(id,"filing-organization:210634462",30,"2011-01-01/2011-12-31",0,"another");
  const h = await history(d1,[{subject:"irs-return:201113149349300141",scope:"organization",source}]);
  assert.equal(h[0].total,1);
  assert.equal(h[0].last,"2010-12-31");
  assert.match(h[0].href,/201113149349300141/);
  // A direct link and an exact return can share a source and geography.
  const exact = { subject: "irs-return:201113149349300141", scope: "organization", source };
  const direct = { subject: "filing-organization:210634462", scope: "direct", source };
  const links = [direct, exact, exact, { ...exact, scope: "system" }];
  const mixed = await history(d1, links);
  assert.deepEqual(mixed.map(r => [r.scope, r.total]).sort(), [["direct", 2], ["organization", 1], ["system", 1]]);
  assert.deepEqual(await history(d1, links, "34007"), []);
  assert.deepEqual(await history(d1, links.map(link => ({ ...link, track: "none" }))), []);
});

test("coverage routes validate filters, escape input, export and respect the API rate limit", async t => {
  const { api, page, d1 } = fixture(t);
  const response = await page("unit=county&q=%3Cscript%3E");
  assert.equal(response.status,200);
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.match(await response.text(),/&lt;script&gt;/);
  for (const query of ["unit=bad","unit=county&county=Erie","unit=county&page=0","unit=tract&question=x","unit=service&format=tsv",
    "scope=all","unit=service&scope=all&format=csv","unit=county&require=finance"])
    assert.equal((await api(query)).status,400);
  const csv = await api("unit=county&format=csv");
  assert.match(csv.headers.get("content-type")!,/text\/csv/);
  assert.match(await csv.text(),/county:42101/);
  const exported = await api("unit=municipality&county=34005&format=csv&scope=all&page=2");
  assert.equal((await exported.text()).trimEnd().split("\r\n").length,41);
  assert.equal((await api("unit=county")).headers.get("cache-control"),"no-store");
  assert.equal(await (await api("unit=county","HEAD")).text(),"");
  assert.equal((await api("unit=county","POST")).status,405);
  const limited = await serveCommonsApi(new Request(origin+"/api/data/v1/coverage"),
    { VALLEY_DATA_DB:d1,DATA_RATE_LIMITER:{limit:async()=>({success:false})} },origin);
  assert.equal(limited.status,429);
  assert.equal(limited.headers.get("retry-after"),"60");
  assert.match(limited.headers.get("access-control-expose-headers")!,/retry-after/i);
  assert.equal(limited.headers.get("cache-control"),"no-store");
  assert.equal(csv.headers.has("retry-after"),false);
});

test("coverage diagnostics include only the validated unit and keep filters out of logs", async t => {
  const { d1 } = fixture(t);
  const logs: Record<string, unknown>[] = [];
  t.mock.method(Math, "random", () => 0);
  t.mock.method(console, "log", line => logs.push(line));
  for (const [query, expected] of [
    ["?unit=tract&q=hidden-detail", "tract"], ["", "hospital"], ["?unit=hidden-detail", undefined],
    ["?unit=constructor", undefined],
  ] as const) {
    const req = new Request(origin + "/api/data/v1/coverage" + query);
    const result = await observeCommons(req, trace => serveCommonsApi(req, { VALLEY_DATA_DB: d1 }, origin, { trace }));
    assert.equal(result.status, expected ? 200 : 400);
    assert.equal(result.headers.has("retry-after"), false);
    assert.equal(logs.at(-1)!.coverageUnit, expected);
  }
  const page = new Request(origin + "/discover/data?view=coverage&unit=county&q=hidden-detail");
  await observeCommons(page, trace => serveCommonsPage(page, { VALLEY_DATA_DB: d1 }, origin, "nonce", {}, { trace }));
  assert.equal(logs.at(-1)!.coverageUnit, "county");
  assert.equal(logs.length, 5);
  assert.doesNotMatch(JSON.stringify(logs), /hidden-detail|constructor|\?unit|SELECT /);
});

test("institutions count visible works once per kind and keep site counties separate from activity dates", async t => {
  const { db, d1 } = fixture(t);
  db.exec(`CREATE TABLE research_institutions(id TEXT PRIMARY KEY,record TEXT);
    CREATE TABLE public_directory_removals(github_id TEXT);
    CREATE TABLE research_facets(field TEXT,value TEXT,id TEXT);
    CREATE TABLE research_visible(id TEXT,group_id TEXT,kind TEXT,activity TEXT);
    INSERT INTO research_institutions VALUES('uni','{"id":"uni","name":"Example","aliases":["Example U"],
      "sites":[{"name":"Main","county":"Camden","place":"Camden"},{"name":"Clinic","county":"Camden","place":"Berlin"},
      {"name":"Center","county":"Bucks","place":"Bristol"}]}');
    INSERT INTO research_facets VALUES('institution','uni','a'),('institution','uni','b'),('institution','uni','c');
    INSERT INTO research_visible VALUES('a','same','publication','2024'),('b','same','publication','2025'),('c','code','project','2022');`);
  const run = (enabled: boolean) => researchCoverage(d1,new URLSearchParams("unit=institution&q=Example+U"),{
    VALLEY_DESK_DB:d1,PUBLICATIONS_PUBLIC_ENABLED:String(enabled) });
  const on = await run(true);
  assert.equal(on.summary.total,2);
  assert.equal(on.rows[0].evidence[1].period,"2024 – 2025");
  assert.equal(on.rows[0].evidence[1].result,"1 work");
  const { content } = await coverageView(d1, new URLSearchParams("unit=institution&q=Example+U"), {
    VALLEY_DESK_DB: d1, PUBLICATIONS_PUBLIC_ENABLED: "true",
  });
  assert.equal(content.match(/Institution-wide listings/g)?.length, 2);
  assert.doesNotMatch(content, /Next step/);
  const off = await run(false);
  assert.doesNotMatch(JSON.stringify(off),/publication|2025/i);
  db.exec("DELETE FROM research_visible");
  assert.equal((await run(true)).summary.found,0);
  db.exec("DROP TABLE public_directory_removals");
  await assert.rejects(run(true));
});

test("CMS releases only count complete fields for the same report, dates and provider", async t => {
  const { db, point, lookup } = fixture(t);
  db.exec(`INSERT INTO hospital_coverage_domains VALUES ('finance','Finance',0);
    INSERT INTO hospital_coverage_sources VALUES ('regional:cms-hospital-cost-report-2024',NULL,'CMS','https://example.org');`);
  const match = { source_id:"regional:cms-hospital-cost-report-2024",subject_id:"facility:390174",scope:"provider",availability:"values" };
  db.prepare("INSERT INTO hospital_coverage_sites VALUES('a','Site','PA','42101','https://example.org',NULL,'City',NULL,NULL,'site','active',1,'page',?)")
    .run(JSON.stringify({finance:{status:"matched",matches:[match]}}));
  const keys = ["net-patient-revenue","less-total-operating-expense","net-income-from-service-to-patients"];
  for (const year of [2022,2023,2024]) for (const k of keys) {
    point(`cms-hospital-cost-report-${year}/${k}`,match.subject_id,0,year+"-01-01/"+year+"-12-31",0,
      year === 2022 && k === keys[2] ? "revision" : "report");
  }
  const q = "question=cms_three_series";
  assert.equal((await lookup(q)).summary.found,0);
  db.exec("UPDATE observations SET other='report'");
  assert.equal((await lookup(q)).summary.found,1);
  db.exec("UPDATE observations SET suppressed=1 WHERE measure_id LIKE '%2023/%'");
  assert.equal((await lookup(q)).summary.found,0);
});

test("question picker binds county to the receiving tool and never accepts a free-form destination", async t => {
  const env = { VALLEY_DATA_DB: fixture(t).d1 };
  const start = (q: string) => serveCommonsPage(new Request(origin + "/discover/data?view=start&" + q), env, origin);
  for (const [id, destination] of Object.entries({
    hospital: "view=coverage&unit=hospital&county=34007", history: "view=history&county=34007",
    finance: "view=finances&cms_county=34007#facilities", sites: "view=sites&county=34007",
    county: "view=coverage&unit=county&county=34007", town: "view=coverage&unit=municipality&county=34007",
    institution: "view=coverage&unit=institution&county=34007", organization: "view=coverage&unit=organization&county=34007",
    poverty: "view=coverage&unit=tract&question=poverty_positive_base&county=34007",
  })) {
    const r = await start("task=" + id + "&county=34007");
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), "/discover/data?" + destination);
  }
  assert.equal((await start("task=finance&county=")).headers.get("location"), "/discover/data?view=finances#facilities");
  for (const q of ["task=//example.org", "task=history&county=34011", "task=history&county=34007&county=34005", "task=sites&task=county"])
    assert.equal((await start(q)).status, 400);
});

test("coverage exports retain the selected denominator after filtering", async t => {
  const { api, point } = fixture(t);
  point(base, tract, 5);
  point(below, tract, 0);
  const q = "unit=tract&county=42101&question=poverty_positive_base&show=found";
  const result = await (await api(q)).json() as { summary: { found: number; total: number } };
  const csv = await (await api(q + "&format=csv")).text();
  assert.equal(result.summary.found, 1);
  assert.ok(result.summary.total > 1);
  assert.ok(csv.trimEnd().endsWith(",1," + result.summary.total + ",42101"));
});

test("direct history stays exact across refresh, source withdrawal, invalidation and rollback", async t => {
  const { db, point, lookup } = fixture(t);
  const read = () => lookup("unit=tract&id=" + tract);
  point(base, tract, 0);
  point(below, tract, null, "2020-2024", 1);
  point(base, tract, null, "");
  point(base, tract, 6, "2019-2023");
  point(base, other, 9);
  const refresh = () => db.exec("BEGIN;" + readFileSync("ops/refresh-geo-history.sql","utf8") + "COMMIT;");
  const before = await read();
  refresh();
  assert.deepEqual(await read(), before);
  assert.equal(before.history![0].periods, 2);
  assert.equal(before.history![0].suppressed, 1);
  db.exec("INSERT INTO commons_sources VALUES ('test','acs-2024-poverty','P','Title','u','u',NULL,'2026','r1',4,0)");
  assert.deepEqual((await read()).history, []);
  db.exec("UPDATE commons_sources SET active=1");
  assert.deepEqual(await read(), before);
  db.exec("BEGIN; DELETE FROM observations");
  assert.deepEqual((await read()).history, []);
  db.exec("ROLLBACK");
  assert.deepEqual(await read(), before);
  db.exec("UPDATE observations SET suppressed=1");
  assert.equal((await read()).history![0].suppressed,4);
  refresh();
  db.exec("UPDATE measures SET geo_types='[]'");
  assert.deepEqual((await read()).history, []);
  db.exec("UPDATE measures SET geo_types='[\"tract\"]'");
  refresh();
  const expected = await read();
  db.exec("DROP TABLE geo_history_ready; DROP TABLE geo_history");
  assert.deepEqual(await read(), expected);
});

test("single tract summaries count only valid points and retain full periods and denominators", async t => {
  const { db, lookup, point } = fixture(t);
  const ids = JSON.parse(readFileSync("scripts/regional-data/coverage/geography.json","utf8")).tracts.slice(0,12).map((code:string) => "tract:" + code);
  for (const measure of [base, "cdc-cwsq-ngmh/diabetes-crdprv"]) {
    const date = measure === base ? "2020-2024" : "2023";
    for (const [i,id] of ids.entries()) point(measure,id,i===2 ? null : i,date,i===3 ? 1 : 0,i===4 ? "stratum" : "");
    point(measure,ids[5],5,date,0,"second");
    point(measure,ids[0],0,"2019");
    point(measure,ids[0],null,"",1);
  }
  db.prepare("UPDATE observations SET county_fips='00000' WHERE geo_id=?").run(ids[6]);
  const read = async () => Promise.all(["", "diabetes_2023","measure:"+base,"measure:"+base+"&period=2019"]
    .flatMap(question => ids.slice(0,7).map((id:string) => lookup("unit=tract&id="+id+"&question="+question))));
  const before = await read();
  db.exec(readFileSync("ops/refresh-geo-history.sql","utf8"));
  assert.deepEqual(await read(),before);
  db.exec("DELETE FROM observations");
  await assert.rejects(lookup("unit=tract&id="+ids[0]+"&question=measure:"+base+"&period=2019"), /Unknown measure period/);
});

test("stored organization lines give the live answer and give way to any newer source", async t => {
  const { db, lookup, point, api } = fixture(t);
  db.exec(`INSERT INTO commons_sources VALUES
    ('interest','first','P','First','https://example.org','https://example.org',NULL,'2026','r1',4,1),
    ('other','second','P','Second','https://example.org','https://example.org',NULL,'2026','r1',1,1)`);
  const add = db.prepare(`INSERT INTO commons_records VALUES (?,?,?,?,?,'registration',?,?,?,?,'ref','https://example.org','page',?)`);
  add.run("1","interest","first","facility:1","facility","2020",null,"34007","reported",'{"name":"Beta"}');
  add.run("2","interest","first","facility:1","facility","2018","2022","34007","suppressed",'{"facility_name_as_reported":"Alpha"}');
  add.run("3","interest","first","school:1","institution","",null,null,"unavailable",'{}');
  add.run("4","interest","first","bond:1","bond-issue","2020",null,null,"reported",'{"name":"Bond"}');
  add.run("5","other","second","facility:1","hospital","2010","2024","34007","reported",'{"name":"Gamma"}');
  point("cost/beds","facility:1",10,"2021");
  point("cost/beds","facility:1",null,"2023",1);
  point("filing/amount","filing-organization:9",5,"2019");
  db.exec("UPDATE observations SET county_fips='34007' WHERE geo_id='facility:1'; UPDATE geographies SET name='Aardvark Hospital' WHERE id='facility:1'");
  const scenarios = ["", "&question=interest", "&question=other", "&county=34007&id=facility:1", "&county=unassigned"].map(q => "unit=organization" + q);
  const read = async () => [await Promise.all(scenarios.map(lookup)), await (await api("unit=organization&format=csv&scope=all")).text()];
  const store = (file: string, track: string, source: string) =>
    db.exec(readFileSync("ops/stored/" + file + ".sql","utf8").replaceAll("{track}", `'${track}'`).replaceAll("{source}", `'${source}'`));
  const live = await read();
  assert.match(JSON.stringify(live), /Aardvark Hospital/);
  store("organization-source","interest","first");
  store("organization-dataset","","regional:cost");
  assert.deepEqual(await read(), live, "some stored, some live");
  store("organization-source","other","second");
  store("organization-dataset","","regional:filing");
  assert.deepEqual(await read(), live, "all stored");
  db.exec("UPDATE organization_lines SET total=total+100, reported=reported+100 WHERE track<>''");
  assert.notDeepEqual(await read(), live, "the stored lines are what a page reads");
  db.exec("UPDATE stored_sources SET revision='r0'"); // the same as a newer source
  assert.deepEqual(await read(), live, "a newer version is read live");
  db.exec("UPDATE commons_sources SET active=0 WHERE track='other'");
  assert.doesNotMatch(JSON.stringify(await lookup("unit=organization")), /Gamma|"other"/);
  db.exec("DROP TABLE organization_lines");
  assert.equal((await lookup("unit=organization&question=interest")).total, 2);
});

test("history rebuilt one dataset at a time matches the full refresh", async t => {
  const { db, point } = fixture(t);
  for (const [i, id] of ["acs-2024-poverty/a","acs-2024-poverty/b","cdc/c"].entries()) {
    point(id,tract,i); point(id,other,i ? null : 4,"2019-2023",i ? 1 : 0); point(id,"county:42101",7); point(id,tract,2,"2020-2024",0,"stratum");
  }
  point("cost/beds","facility:1",10);
  const read = () => ["geo_history","tract_coverage"].map(table => db.prepare(`SELECT * FROM ${table} ORDER BY 1,2`).all());
  db.exec(readFileSync("ops/refresh-geo-history.sql","utf8"));
  const [histories, coverage] = read();
  db.exec("DELETE FROM geo_history; DELETE FROM tract_coverage");
  for (const row of db.prepare("SELECT id FROM datasets").all())
    db.exec(readFileSync("ops/stored/history-dataset.sql","utf8").replaceAll("{source}", `'${row.id}'`));
  assert.ok(histories!.length > 2 && coverage!.length > 2);
  assert.deepEqual(read(), [histories, coverage]);
});

test("a warm organization cache follows an unversioned correction through rebuild", async t => {
  const { db, d1, lookup, page, api, point } = fixture(t);
  const kept = new Map<string, Response>();
  d1.projections = { build: "v1", store: {
    async match(key: Request) { return kept.get(key.url)?.clone(); },
    async put(key: Request, response: Response) { kept.set(key.url, response); },
  } };
  point("cost/beds", "facility:42101001", 7, "2024");
  const rebuild = () => {
    db.exec(readFileSync("ops/stored/organization-dataset.sql", "utf8").replaceAll("{source}", "'regional:cost'"));
    db.exec(readFileSync("ops/refresh-geo-history.sql", "utf8"));
  };
  const query = "unit=organization";
  rebuild();
  assert.equal((await lookup(query)).summary.found, 1);
  assert.equal(kept.size, 1);
  for (const suppressed of [1, 0]) {
    db.prepare("UPDATE observations SET suppressed=?,value=?").run(suppressed, suppressed ? null : 7);
    const label = suppressed ? "Suppressed" : "1 reported";
    const size = kept.size;
    for (const pending of [true, false]) {
      if (!pending) rebuild();
      assert.equal((await lookup(query)).summary.found, 1 - suppressed);
      assert.match(await (await page(query)).text(), new RegExp(label));
      assert.match(await (await api(query)).text(), new RegExp(label));
      assert.equal(kept.size, pending ? size : size + 1);
    }
  }
});

test("direct record deletions, repeated corrections and line loss cannot reuse warm counts", async t => {
  const { db, d1, lookup } = fixture(t);
  const kept = new Map<string, Response>();
  d1.projections = { build: "v1", store: {
    async match(key: Request) { return kept.get(key.url)?.clone(); },
    async put(key: Request, response: Response) { kept.set(key.url, response); },
  } };
  const query = "unit=organization";
  const add = `INSERT INTO commons_records VALUES('1','institutions','schools','school:1','institution','registration',
    '2020','2021','34007','reported','a','url','a','{"name":"University"}')`;
  const rebuild = () => db.exec(readFileSync("ops/stored/organization-source.sql", "utf8")
    .replaceAll("{track}", "'institutions'").replaceAll("{source}", "'schools'"));
  db.exec(`INSERT INTO commons_sources VALUES('institutions','schools','A','Title','url','url',NULL,'2026','r1',1,1);
    ${add}`);
  rebuild();
  assert.equal((await lookup(query)).summary.found, 1);
  assert.equal(kept.size, 1);
  db.exec("DELETE FROM commons_records WHERE id='1'");
  assert.equal((await lookup(query)).total, 0);
  db.exec(add);
  assert.equal((await lookup(query)).summary.found, 1);
  db.exec("UPDATE commons_records SET status='suppressed' WHERE id='1'");
  assert.equal((await lookup(query)).summary.found, 0);
  assert.equal(kept.size, 1);
  rebuild();
  assert.equal((await lookup(query)).total, 1);
  assert.equal(kept.size, 2);
  db.exec("DELETE FROM organization_lines WHERE source_id='schools'");
  assert.equal((await lookup(query)).total, 1);
  assert.equal(kept.size, 3);
  db.exec("DELETE FROM commons_records; DELETE FROM commons_sources");
  assert.equal((await lookup(query)).total, 0);
});
