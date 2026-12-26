import { answers, serveDataAnswer } from "../src/data/commons-answers";
import { graphicIndex, graphics, serveGraphic } from "../src/data/commons-editions";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { starts } from "../src/data/commons-explorer";
import { publishedShortcuts, shortcuts } from "../src/ingest/public-directory-shortcuts";
import { serveDirectorySearch } from "../src/ingest/public-directory-search";

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE commons_unified_release(id INTEGER, generation INTEGER, revision TEXT);
    INSERT INTO commons_unified_release VALUES(1,2,'directory-2');
    CREATE TABLE commons_entities(generation INTEGER,kind TEXT,id TEXT,body TEXT);
    CREATE TABLE commons_aliases(generation INTEGER,kind TEXT,id TEXT,alias TEXT);
    CREATE VIRTUAL TABLE commons_search USING fts5(name,terms,kind UNINDEXED,generation UNINDEXED,id UNINDEXED);
    CREATE TABLE hospital_coverage_sites(id TEXT,name TEXT,city TEXT,county_fips TEXT,status TEXT);
    INSERT INTO hospital_coverage_sites VALUES('nj:test','Harbor Hospital','Camden','34007','listed'),
      ('nj:other','Riverside Hospital','Camden','34007','listed');
    INSERT INTO commons_search VALUES('Original Medical Center','','hospital',2,'facility:310123'),
      ('Example Medicine','','drug',2,'J1234'), ('Discontinued Drug','','drug',1,'J9999');
  `);
  const card = { name: "Riverside Hospital", id: "facility:310123", ccn: "310123", status: "open",
    names: ["Original Medical Center"], covers: { campuses: [
      { site_id: "nj:test", name: "Harbor Hospital" }, { site_id: "nj:other", name: "Riverside Hospital" },
    ] }, program_340b: { entity_id: "facility:310123", registrations: [{ id_340b: "DSH310123" }] } };
  sql.prepare("INSERT INTO commons_entities VALUES (2,'hospital',?,?)").run(card.id, JSON.stringify(card));
  for (const alias of ["310123", "provider:310123", "facility:310123", "nj:test", "dsh310123"])
    sql.prepare("INSERT INTO commons_aliases VALUES (2,'hospital',?,?)").run(card.id, alias);
  const db = { prepare(query: string) {
    const select = <T>(args: unknown[]) => Promise.resolve({ results: sql.prepare(query).all(...args as never[]) as T[] });
    return { all: <T>() => select<T>([]), bind: (...args: unknown[]) => ({ all: <T>() => select<T>(args) }) };
  } };
  const origin = "https://example.org";
  const ask = (q: string, commons = true) => serveDirectorySearch(new Request(origin + "/discover/search?" + new URLSearchParams({ q })),
    db, origin, undefined, { commons, publications: true, studies: true, datasets: true });
  return { db, sql, ask };
}

test("search reuses explorer questions, checks qualifiers and preserves explicit research searches", async t => {
  const { db, sql, ask } = fixture();
  t.after(() => sql.close());
  for (const [title, choice] of starts) {
    const [hit] = await shortcuts(db, title.toUpperCase(), true);
    const params = new URL(hit!.href, "https://example.org").searchParams;
    assert.equal(params.get("view"), "explore");
    for (const [k, v] of Object.entries(choice)) assert.equal(params.get(k), v);
  }
  const page = await (await ask("Where is life expectancy highest?")).text();
  assert.match(page, /a=county-health-rankings-2025%2Fv147&amp;chart=rank&amp;period=2020-2022/);
  assert.match(page, /q=Where\+is\+life\+expectancy\+highest%3F/);
  for (const q of ["Montgomery County, Maryland", "Montgomery MD", "Camden County, GA", "Camden County, Georgia",
    "Montgomery County MD clinical trials", "Delaware County, New York clinical trials", "Camden County FIPS 42101 publications"]) {
    const response = await ask(q);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /do not match/, q);
  }
  for (const q of ["Philadelphia 19104 clinical trials", "Camden 08103 hospital", "Philadelphia OR Camden studies",
    "Philadelphia FIPS 42101 and Montgomery County FIPS 42091"]) {
    assert.equal((await ask(q, false)).status, 302, q);
  }
  assert.equal((await ask("Camden County NJ FIPS 34007 clinical trials")).headers.get("location"), "/discover/works?kind=study&county=camden");
  assert.equal((await ask("Philadelphia 19104 clinical trials")).headers.get("location"), "/discover/works?kind=study&county=philadelphia&site=19104");
  assert.equal((await ask("clinical trials about asthma in ZIP code 08103")).headers.get("location"), "/discover/works?kind=study&site=08103&q=asthma");
  assert.equal((await ask("CHOP research software")).headers.get("location"), "/discover/works?kind=project&institution=chop");
  assert.equal((await ask("asthma trials")).headers.get("location"), "/discover/works?kind=study&q=asthma");
  assert.equal((await ask("310123", false)).status, 302);
  for (const q of ["Where was life expectancy highest in 2010?", "2050 households", "2060 population",
    "How have overdose deaths changed in Camden County, NJ?", "hospital parking prices", "Camden County library hours",
    "retail drug prices only, exclude hospitals", "What will my Example Medicine cost at the hospital?"])
    assert.deepEqual(await shortcuts(db, q, true), [], q);
});

test("Philadelphia VA hospital queries resolve the current facility and explicit research intent", async t => {
  const { sql, ask } = fixture();
  t.after(() => sql.close());
  const name = "Philadelphia VA Medical Center";
  const id = "facility:39009F";
  sql.prepare("INSERT INTO commons_entities VALUES (2,'hospital',?,?)")
    .run(id, JSON.stringify({ id, name, ccn: "39009F", status: "open" }));
  for (const q of [name, "Philadelphia VA hospital", "Philly VA Hospital", "Philadelphia VA wait times",
    "Philadelphia VA hospital wait times", "Philadelphia VA Medical Center wait time",
    "Philadelphia VA hospital wait times today", "Philadelphia VA wait time right now?"]) {
    const response = await ask(q);
    const body = await response.text();
    assert.equal(response.status, 200, q);
    assert.match(body, /view=hospital&amp;id=facility%3A39009F/, q);
    assert.doesNotMatch(body, /do not match|emergency-visits/, q);
    if (/wait/.test(q)) assert.match(body, /current wait times/i);
  }
  for (const commons of [false, true]) {
    assert.equal((await ask("Philadelphia VA hospital clinical trials", commons)).headers.get("location"),
      "/discover/works?kind=study&institution=philadelphia-va-medical-center");
    assert.equal((await ask("Philadelphia VA Hospital, PA clinical trials", commons)).headers.get("location"),
      "/discover/works?kind=study&institution=philadelphia-va-medical-center");
    assert.equal((await ask("Philadelphia VA Hospital, Delaware County trials", commons)).headers.get("location"),
      "/discover/works?kind=study&institution=philadelphia-va-medical-center&county=delaware");
    assert.equal((await ask("asthma publications at Philadelphia VA Hospital", commons)).headers.get("location"),
      "/discover/works?kind=publication&institution=philadelphia-va-medical-center&q=asthma");
    assert.equal((await ask("Philadelphia VA hospital trials in Philadelphia County PA", commons)).headers.get("location"),
      "/discover/works?kind=study&institution=philadelphia-va-medical-center&county=philadelphia");
  }
  for (const q of ["Philadelphia, VA hospital", "Philadelphia VA clinical trials", "Philadelphia County VA hospital",
    "Philadelphia Virginia hospital", "Philadelphia in VA hospital", "Camden VA hospital", "Philadelphia VA hospitals",
    "Philadelphia VA hospital trials in Philadelphia County VA", "Philadelphia VA hospital trials in Georgia Camden County",
    "Philadelphia VA Hospital, Virginia trials", "Philadelphia VA Hospital, VA studies"]) {
    assert.match(await (await ask(q)).text(), /do not match/, q);
  }
  sql.exec("UPDATE commons_unified_release SET generation=3");
  assert.doesNotMatch(await (await ask("Philadelphia VA hospital")).text(), /39009F/);
});

test("state prefixes qualify the adjacent county without swallowing ordinary connectors", async t => {
  const { sql, ask } = fixture();
  t.after(() => sql.close());
  for (const q of ["Georgia Camden County clinical trials", "clinical trials in GA Camden County",
    "Georgia (Camden County) clinical trials", "Georgia Camden clinical trials", "Georgia (Camden) studies", "GA, Camden, clinical trials",
    "Georgia: Camden publications", "Maryland Montgomery trials", "New York Delaware studies", "GA (Camden County) studies",
    "Georgia’s Camden County publications", "GA: Camden County trials", "Georgia — Camden County studies",
    "Maryland Montgomery County software", "New York Delaware County datasets",
    "Pennsylvania Camden County trials", "NJ Montgomery County studies", "NJ Camden County GA studies",
    "Georgia Camden County NJ clinical trials", "Georgia Camden County hospitals", "GA Camden County FIPS 34007"]) {
    const response = await ask(q);
    assert.equal(response.status, 200, q);
    assert.match(await response.text(), /do not match/, q);
  }
  for (const q of ["NJ Camden County clinical trials", "New Jersey’s Camden County clinical trials",
    "New Jersey Camden clinical trials", "New Jersey (Camden County) studies",
    "clinical trials IN Camden County", "show me Camden County trials", "Camden County, NJ trials"]) {
    assert.equal((await ask(q)).headers.get("location"), "/discover/works?kind=study&county=camden", q);
  }
  assert.equal((await ask("PA Delaware County asthma studies")).headers.get("location"),
    "/discover/works?kind=study&county=delaware&q=asthma");
  assert.equal((await ask("CT Philadelphia clinical trials")).headers.get("location"),
    "/discover/works?kind=study&county=philadelphia&q=ct");
  assert.equal((await ask("MS Camden clinical trials")).headers.get("location"),
    "/discover/works?kind=study&county=camden&q=ms");
  for (const q of ["Philadelphia OR Camden County studies", "Philadelphia County, PA, Camden County, NJ trials",
    "Camden County, NJ, Philadelphia County, PA trials", "Philadelphia PA, Camden County NJ clinical trials"]) {
    assert.equal((await ask(q)).headers.get("location"), "/discover/works?kind=study&county=philadelphia&county=camden", q);
  }
  assert.equal((await ask("Delaware, Chester County clinical trials")).headers.get("location"),
    "/discover/works?kind=study&county=chester&county=delaware");
  assert.equal((await ask("PA Bucks County, PA Delaware County trials")).headers.get("location"),
    "/discover/works?kind=study&county=bucks&county=delaware");
});

test("site, prior name, reporting ID and registration lead to distinct current records", async t => {
  const { db, sql } = fixture();
  t.after(() => sql.close());
  for (const q of ["Harbor Hospital", "NJ:test", "CCN 310123", "provider:310123", "facility:310123", "Original Medical Center"]) {
    const hits = await shortcuts(db, q, true);
    assert.equal(hits[0]?.href, "/discover/data?view=hospital&id=facility%3A310123", q);
    assert.match(hits[0]!.source, /Shared reporting profile for 2 campuses/);
    assert.equal(hits.filter(h => h.href.endsWith("#site-checklist")).length, 2);
  }
  const [registration] = await shortcuts(db, "DSH310123", true);
  assert.match(registration!.title, /Riverside Hospital .*DSH310123/);
  assert.match(registration!.href, /view=340b&subject=facility%3A310123/);
  assert.match((await shortcuts(db, "Example Medicine prices across hospitals", true))[0]!.href, /view=drug-prices&drug=J1234/);
  assert.deepEqual(await shortcuts(db, "Discontinued Drug prices across hospitals", true), []);
  sql.exec("UPDATE commons_unified_release SET generation=3");
  assert.deepEqual(await shortcuts(db, "310123", true), []);
  const [site] = await shortcuts(db, "Harbor Hospital", true);
  assert.match(site!.href, /view=hospital-coverage&county=34007&site=nj%3Atest#site-checklist/);
});

test("published titles and complete questions lead to working comparisons or dated answers without a roster lookup", async t => {
  const { ask, sql } = fixture();
  t.after(() => sql.close());
  let reads = 0;
  const noReads = { prepare(): never { reads++; throw new Error("Static comparison should not need SQL"); } };
  const origin = "https://example.org", nav = { commons: true, studies: true, publications: true, datasets: true };
  const cases: [string, string][] = [
    ["emergency room times", graphicIndex + "/emergency-visits"],
    ["HUP vs Cooper wait times", graphicIndex + "/emergency-visits"],
    ["Cooper versus HUP ER visit times", graphicIndex + "/emergency-visits"],
    ["graphics", graphicIndex],
    ["hospital inspections", graphicIndex + "/hospital-inspections"],
    ["research questions", "/discover/data/answers"],
    ["uninsured poverty", "/discover/data/answers/poverty-insurance/2020-2024"],
    ["ACS table C27016", "/discover/data/answers/poverty-insurance/2020-2024"],
    ["C27016 in Philadelphia County, PA", "/discover/data/answers/poverty-insurance/2020-2024?county=42101#selection"],
    ["poverty and health insurance in Camden County, NJ", "/discover/data/answers/poverty-insurance/2020-2024?county=34007#selection"],
    ["did overdose deaths go down", answers.find(a => a.current.endsWith("/overdoses"))!.permanent],
    ["CDC PLACES gaps", "/discover/data/answers/county-coverage/2025"],
  ];
  for (const g of graphics) cases.push([g.title, graphicIndex + "/" + g.slug]);
  for (const a of answers) cases.push([a.title, a.permanent]);
  for (const [question, href] of cases) {
    const hits = publishedShortcuts(question, true);
    assert.ok(hits.some(h => h.href === href), question);
    const request = new Request(origin + "/discover/search?" + new URLSearchParams({ q: question }));
    const response = await serveDirectorySearch(request, noReads, origin, undefined, nav);
    assert.equal(reads, 0, question);
    assert.equal(response.status, 200, question);
    assert.ok((await response.text()).includes('href="' + href + '"'), question);
    const route = href.startsWith(graphicIndex) ? serveGraphic : serveDataAnswer;
    const target = route(new Request(origin + href), origin, undefined, nav);
    assert.equal(target.status, 200, href);
    if (href.includes("#")) assert.ok((await target.text()).includes('id="selection"'));
  }
  for (const q of ["HUP vs Cooper wait times today", "Temple vs Cooper wait times", "uninsured poverty in Camden County, GA",
    "C27016 in Philadelphia County, NJ", "CDC PLACES gaps in 2018", "did overdose deaths go down in New York", "emergency room times for children"]) {
    assert.doesNotMatch(await (await ask(q)).text(), /href="\/discover\/data\/(?:answers|graphics)\//, q);
  }
});

test("cost hints preserve supported filters and link to the stated comparison", async t => {
  const { db, sql, ask } = fixture();
  t.after(() => sql.close());
  for (const [q, target, scope] of [
    ["Find hospital price files in Chester County", "prices&county=42029", "Chester County, PA"],
    ["Active 340B pharmacy contracts in Bucks County", "340b&county=42017#counties", "parent registration"],
    ["How many 340B sites participate in Philly?", "340b&county=42101#counties", "Philadelphia County, PA"],
    ["340B registration starts and ends by year", "340b#by-year", "all covered entities"],
    ["Medicare 340B remedy payments", "340b#remedy", "2018 to 2022"],
    ["Jefferson vs Blue Cross inpatient rates", "rate-schedules", "network match is unverified"],
    ["Hospital drug prices versus Medicare Part B", "drug-prices", "billing unit"],
    ["Compare prices for MRIs across hospitals", "prices", "service lookup"],
    ["What does a hospital charge for an MRI?", "prices", "service lookup"],
    ["Compare hospital MRI prices", "prices", "service lookup"],
    ["What do hospitals charge for a CT scan?", "prices", "service lookup"],
  ] as const) {
    const hits = await shortcuts(db, q, true);
    assert.deepEqual(hits.map(h => h.href), ["/discover/data?view=" + target], q);
    assert.ok([hits[0]!.title, hits[0]!.source].join(" ").includes(scope), q);
    const body = await (await ask(q)).text();
    assert.match(body, /href="\/discover\/works\?/, q);
  }
});

test("cost hints withhold unverified hospital files and mismatched groupings", async t => {
  const { db, sql, ask } = fixture();
  t.after(() => sql.close());
  for (const q of [
    "CHOP price list", "Chester County Hospital charges", "Cooper Hospital price list in Chester County",
    "Where does Cooper publish its charges for procedures?", "Bryn Mawr Hospital price list",
    "340B pharmacy agreements by hospital", "How many hospitals participate in 340B?",
    "How many 340B pharmacy sites are active?", "340B registration starts by county",
    "Are more clinics joining 340B than leaving?", "340B Medicare payments", "340B remedy payments to clinics",
    "Hospital price files in Camden County and Gloucester County", "Hospital charges in Chester County SC",
    "340B sites in Montgomery County MD", "Philadelphia hospital price files in Bucks County",
    "How much will my hospital MRI cost?", "Medicare Part D vs hospital drug prices",
    "Jefferson inpatient rates vs Aetna", "Hospital MRI prices under my insurance", "No hospital price lists",
  ]) assert.deepEqual(await shortcuts(db, q, true), [], q);
  assert.match((await ask("papers about Medicare 340B payments")).headers.get("location") ?? "", /kind=publication/);
});

test("an unverified disclosure request can reach the directory without guessing a file or a county", async t => {
  const { sql, ask } = fixture();
  t.after(() => sql.close());
  for (const q of ["CHOP price list", "Jefferson Cherry Hill price file in PA", "Hospital price files in Camden County and Gloucester County"]) {
    const response = await ask(q);
    assert.equal(response.status, 200, q);
    const page = await response.text();
    assert.match(page, /href="\/discover\/data\?view=prices">Search all nine counties by hospital or campus name/, q);
    assert.doesNotMatch(page, /view=prices&amp;(?:file|county)=/, q);
    assert.match(page, /Search the research directory/);
  }
  assert.equal((await ask("CHOP price list", false)).status, 302);
  assert.match((await ask("papers about hospital price transparency")).headers.get("location") ?? "", /kind=publication/);
  for (const q of ["No hospital price lists", "Cost estimate from CHOP price list", "Hospital parking price sheet"])
    assert.doesNotMatch(await (await ask(q)).text(), /Search all nine counties/);
});
