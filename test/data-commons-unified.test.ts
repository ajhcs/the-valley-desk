import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { serveCommonsApi } from "../src/data/commons";
import { ftsQuery } from "../src/data/commons-unified";

const body = (value: unknown) => JSON.stringify(value);
const origin = "https://thevalleydesk.org";

function fixture(t: test.TestContext, loaded = true) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync("migrations-data").sort()) {
    if (file.endsWith(".sql")) sql.exec(readFileSync("migrations-data/" + file, "utf8"));
  }
  const insert = (table: string, columns: string, ...values: unknown[]) =>
    sql.prepare(`INSERT INTO ${table}(${columns}) VALUES(${values.map(() => "?").join(",")})`).run(...values as never[]);
  for (const generation of [1, 2]) {
    // Generation 1 is an older load still being pruned; only generation 2 may be served.
    const tag = generation === 1 ? "stale" : "current";
    const e = (kind: string, id: string, b: object) => insert("commons_entities", "generation,kind,id,body", generation, kind, id, body({ ...b, tag }));
    const item = (kind: string, id: string, collection: string, key: string, b: object) =>
      insert("commons_entity_items", "generation,kind,id,collection,key,body", generation, kind, id, collection, key, body({ ...b, tag }));
    const alias = (a: string, kind: string, id: string) => insert("commons_aliases", "generation,alias,kind,id", generation, a, kind, id);
    const name = (table: string, n: string, terms: string, kind: string, id: string, county: string | null, weight: number) =>
      insert(table, "name,terms,generation,kind,id,county_fips,weight", n, terms, generation, kind, id, county, weight);
    e("hospital", "facility:390174", { id: "facility:390174", ccn: "390174", name: "Thomas Jefferson University Hospital",
      links: { records: "/api/data/v1/records?subject_id=facility:390174", contract_pharmacies: "/api/data/v1/hospitals/facility:390174/contract-pharmacies" } });
    e("hospital", "facility:310014", { id: "facility:310014", ccn: "310014", name: "Cooper University Hospital" });
    e("hospital", "facility:390111", { id: "facility:390111", ccn: "390111", name: "Hospital of the University of Pennsylvania" });
    e("340b-entity", "facility:390174", { id: "facility:390174", registrations: [{ id_340b: "DSH390174" }] });
    e("340b-entity", "hrsa-340b:CH020070", { id: "hrsa-340b:CH020070", name: "A health center" });
    e("340b", "", { as_of: "2026-12-10", counties: [{ county_fips: "42101", sites: 571 }, { county_fips: "34007", sites: 60 }] });
    e("340b", "dsh", { lanes: { participating: 21 } });
    e("county", "42101", { fips: "42101", name: "Philadelphia" });
    for (const [key, n, status, type, prices] of [["34007:cooper university hospital:310014", "Cooper University Hospital", "open", "acute", true], ["42101:hahnemann university hospital:390290", "Hahnemann University Hospital", "closed", "acute", false], ["42101:hospital of the university of pennsylvania:390111", "Hospital of the University of Pennsylvania", "open", "acute", true], ["42101:thomas jefferson university hospital:390174", "Thomas Jefferson University Hospital", "open", "acute", false], ["42101:wills eye hospital:390331", "Wills Eye Hospital", "open", "other", true]] as const) {
      const ccn = key.split(":")[2];
      item("list", "hospitals", "rows", key, { id: "facility:" + ccn, ccn, name: n, county_fips: key.slice(0, 5), status, type, data: { prices } });
    }
    // Filed in Camden, with a campus in Gloucester.
    item("list", "hospitals", "rows", "34007:jefferson stratford hospital:310086", { id: "facility:310086", ccn: "310086", name: "Jefferson Stratford Hospital",
      county_fips: "34007", counties: ["34007", "34015"], status: "open", type: "acute", data: { prices: true } });
    for (const [status, pharmacy] of [["active", "a"], ["active", "b"], ["active", "c"], ["ended", "d"], ["future", "e"]]) {
      item("340b-entity", "facility:390174", "contract-pharmacies", `${status}:${pharmacy}:r${pharmacy}`, { pharmacy, status, ...(pharmacy === "c" ? { store_closed: { reports: [] } } : {}) });
    }
    for (const [key, county] of [["audit:2025-03-01:a1", "42101"], ["audit:2024-05-01:a2", "34007"], ["audit:2023-01-01:a3", "42101"], ["remedy:2023-01-15:r1", "42101"]]) {
      item("340b", "", "events", key, { kind: key.split(":")[0], date: key.split(":")[1], county_fips: county, record_id: key });
    }
    alias("390174", "hospital", "facility:390174");
    alias("390174", "340b-entity", "facility:390174");
    alias("dsh390174", "hospital", "facility:390174");
    alias("dsh390174", "340b-entity", "facility:390174");
    alias("aaaaaaaaaaaaaaaa", "hospital", "facility:390174");
    alias("aaaaaaaaaaaaaaaa", "price-file", "aaaaaaaaaaaaaaaa");
    alias("231352685", "hospital", "facility:390174");
    alias("231352685", "hospital", "facility:390111");
    alias("ch020070", "340b-entity", "hrsa-340b:CH020070");
    name("commons_search", "Thomas Jefferson University Hospital", "390174 Philadelphia", "hospital", "facility:390174", "42101", 1);
    name("commons_search", "Cooper University Hospital", "310014 Camden", "hospital", "facility:310014", "34007", 1);
    name("commons_search", "Keytruda pembrolizumab", "J9271", "drug", "J9271", null, 0.9);
    name("commons_code_search", "Heart failure, unspecified", "I50.9", "code", "ICD10CM:I50.9", null, 0.4);
    name("commons_code_search", "Heart failure and shock with MCC", "291", "code", "MS-DRG:291", null, 0.4);
  }
  if (loaded) insert("commons_unified_release", "id,generation,revision,loaded,about", 1, 2, "e".repeat(64), "2026-12-16", body({ counts: {} }));
  const statements: { text: string; args: unknown[] }[] = [];
  const db = {
    prepare(text: string) {
      const all = async <T>(...args: unknown[]) => {
        statements.push({ text, args });
        return { results: sql.prepare(text).all(...args as never[]) as T[] };
      };
      return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
    },
  };
  const kept = new Map<string, Response>();
  const store = {
    async match(key: Request) {
      return kept.get(key.url)?.clone();
    },
    async put(key: Request, value: Response) { kept.set(key.url, value.clone()); },
  };
  const api = async (path: string, cached = false) => serveCommonsApi(new Request(origin + "/api/data/v1" + path),
    { VALLEY_DATA_DB: db as never, ...(cached ? { CF_VERSION_METADATA: { id: "build" } } : {}) }, origin, cached ? { store } : {});
  return { api, statements, sql };
}

test("search reads names first, codes only to fill, and serves the current generation", async t => {
  const { api } = fixture(t);
  const jeff = await (await api("/search?q=jefferson")).json();
  assert.deepEqual(jeff.results.map((r: { id: string }) => r.id), ["facility:390174"]);
  assert.equal(jeff.results[0].href, origin + "/api/data/v1/hospitals/facility:390174");
  assert.equal(jeff.results[0].county, "Philadelphia");
  const heart = await (await api("/search?q=heart%20failure")).json();
  assert.deepEqual(heart.results.map((r: { id: string }) => r.id).sort(), ["ICD10CM:I50.9", "MS-DRG:291"]);
  assert.equal(heart.results.find((r: { id: string }) => r.id === "MS-DRG:291").href, origin + "/api/data/v1/codes/MS-DRG/291");
  const camden = await (await api("/search?q=university&county=camden")).json();
  assert.deepEqual(camden.results.map((r: { id: string }) => r.id), ["facility:310014"]);
  const drug = await (await api("/search?q=pembro&kind=drug")).json();
  assert.deepEqual(drug.results.map((r: { id: string }) => r.id), ["J9271"]);
  const csv = await (await api("/search?q=university&format=csv")).text();
  assert.match(csv.split("\r\n")[0], /^kind,id,name,county_fips,county,href/);
  assert.equal((await api("/search?q=a")).status, 400);
  assert.equal((await api("/search?q=x&kind=planet")).status, 400);
});

test("a dated table is discoverable outside the live catalog without widening the SQL search", async t => {
  const { api, statements } = fixture(t);
  const lookup = async (q: string) => (await api("/search?q=" + q)).json();
  const miss = await lookup("absent-topic");
  assert.deepEqual(miss.results, []);
  assert.equal(miss.related_editions, undefined);
  const queries = statements.splice(0).map(s => s.text);
  const answer = await lookup("uninsured+poverty");
  assert.deepEqual(statements.map(s => s.text), queries);
  assert.deepEqual(answer.results, []);
  const [row] = answer.related_editions;
  assert.equal(row.id, "poverty-insurance");
  assert.equal(row.edition, "2020-2024");
  assert.equal(row.table.url, origin + "/data-answers/poverty-insurance/2020-2024/counties.csv");
  assert.deepEqual((await lookup("C27016")).related_editions, [row]);
  assert.deepEqual((await lookup("Philadelphia+19-64+2020-2024+poverty")).related_editions, [row]);
  assert.equal((await lookup("diabetes+Camden")).related_editions[0].table.name, "grid.csv");
  assert.equal((await lookup("diabetes+Bucks+2023")).related_editions[0].table.name, "grid.csv");
  assert.equal((await lookup("sleep+2023")).related_editions, undefined);
  assert.equal((await lookup("Camden+diabetes+2022")).related_editions, undefined);
  assert.equal((await lookup("overdoses+2022")).related_editions[0].table.name, "counts.csv");
  assert.equal((await lookup("overdoses+Philadelphia")).related_editions[0].table.name, "counts.csv");
  for (const term of ["C27016+2010", "poverty+Florida", "insurance&kind=dataset", "poverty&county=Camden"]) {
    assert.equal((await lookup(term)).related_editions, undefined, term);
  }
  assert.doesNotMatch(await (await api("/search?q=insurance&format=csv")).text(), /related_editions|poverty-insurance/);
});

test("search rejects unsupported and repeated selectors before querying either search index", async t => {
  const { api, statements } = fixture(t);
  for (const filters of [
    "kind=code&county=Bucks", "kind=code&kind=hospital", "kind=code&kind=code",
    "q=failure", "kind=code&system=ICD10CM&system=MS-DRG", "size=1&size=2",
    "format=json&format=csv", "format=xml", "county=Bucks&county=Camden", "county_fips=42017",
  ]) {
    const response = await api("/search?q=heart&" + filters);
    assert.equal(response.status, 400, filters);
    assert.equal((await response.json()).error, "invalid_query", filters);
  }
  assert.ok(!statements.some(s => s.text.includes(" MATCH ")));
  const codes = await (await api("/search?q=heart&kind=code&system=MS-DRG")).json();
  assert.deepEqual(codes.results.map((r: { id: string }) => r.id), ["MS-DRG:291"]);
  const local = await (await api("/search?q=university&county=Camden&county=34007")).json();
  assert.deepEqual(local.results.map((r: { id: string }) => r.id), ["facility:310014"]);
});

test("search terms are quoted prefixes, so FTS syntax in q cannot change the query", () => {
  assert.equal(ftsQuery('heart AND "failure" NOT x*'), '"heart"* "and"* "failure"* "not"*');
  assert.equal(ftsQuery("J9271"), '"j9271"*');
  assert.equal(ftsQuery("Hôpital"), '"hopital"*');
  assert.equal(ftsQuery("!!"), undefined);
});

test("resolve rejects competing IDs and unsupported filters before looking up a match", async t => {
  const { api, statements } = fixture(t);
  for (const query of ["", "id=", "id=390174&id=390111", "id=390174&id=390174", "id=390174&kind=drug", "id=390174&format=csv"]) {
    const response = await api("/resolve?" + query);
    assert.equal(response.status, 400, query);
    assert.equal((await response.json()).error, "invalid_query", query);
  }
  assert.ok(!statements.some(s => s.text.includes("FROM commons_aliases")));
});

test("any identifier resolves to the hospital card, with absolute links", async t => {
  const { api } = fixture(t);
  for (const id of ["facility:390174", "390174", "DSH390174", "aaaaaaaaaaaaaaaa"]) {
    const card = await (await api("/hospitals/" + id)).json();
    assert.equal(card.id, "facility:390174", id);
    assert.equal(card.tag, "current");
    assert.equal(card.links.records, origin + "/api/data/v1/records?subject_id=facility:390174");
  }
  const both = await api("/hospitals/231352685");
  assert.equal(both.status, 300);
  const choices = (await both.json()).choices.map((c: { id: string }) => c.id).sort();
  assert.deepEqual(choices, ["facility:390111", "facility:390174"]);
  assert.equal((await api("/hospitals/999999")).status, 404);
  const resolved = await (await api("/resolve?id=DSH390174")).json();
  assert.deepEqual(resolved.matches.map((m: { kind: string }) => m.kind).sort(), ["340b-entity", "hospital"]);
});

test("hospital list pages by key and narrows by county name or FIPS", async t => {
  const { api } = fixture(t);
  const first = await (await api("/hospitals?size=2")).json();
  assert.deepEqual(first.hospitals.map((h: { ccn: string }) => h.ccn), ["310014", "310086"]);
  assert.ok(first.next.startsWith(origin + "/api/data/v1/hospitals?"));
  const rest = await (await api("/hospitals?size=3&after=" + encodeURIComponent(first.next_after))).json();
  assert.deepEqual(rest.hospitals.map((h: { ccn: string }) => h.ccn), ["390111", "390174", "390331"]);
  assert.equal(rest.next, null);
  for (const county of ["Philadelphia", "42101", "philadelphia county"]) {
    const phl = await (await api("/hospitals?county=" + encodeURIComponent(county))).json();
    assert.deepEqual(phl.hospitals.map((h: { ccn: string }) => h.ccn), ["390111", "390174", "390331"], county);
  }
  assert.equal((await api("/hospitals?county=Kent")).status, 400);
  const gloucester = await (await api("/hospitals?county=Gloucester")).json();
  assert.deepEqual(gloucester.hospitals.map((h: { ccn: string }) => h.ccn), ["310086"]); // a campus lists in its own county
  const csv = await (await api("/hospitals?format=csv")).text();
  assert.equal(csv.split("\r\n").length, 7);
  assert.ok(csv.startsWith("id,ccn,name,type,status,"));
});

test("hospital list shows open hospitals unless asked, and filters by type and data", async t => {
  const { api } = fixture(t);
  const ccns = async (q: string) => (await (await api("/hospitals?" + q)).json()).hospitals.map((h: { ccn: string }) => h.ccn);
  assert.deepEqual(await ccns("status=closed"), ["390290"]);
  assert.deepEqual(await ccns("status=all&county=42101"), ["390290", "390111", "390174", "390331"]);
  assert.deepEqual(await ccns("type=acute&has=prices"), ["310014", "310086", "390111"]);
  const paged = await (await api("/hospitals?type=acute&size=1")).json();
  assert.ok(paged.next.includes("type=acute"));
  assert.deepEqual(await ccns("type=acute&size=1&after=" + encodeURIComponent(paged.next_after)), ["310086"]);
  assert.equal((await api("/hospitals?type=spa")).status, 400);
  assert.equal((await api("/hospitals?has=parking")).status, 400);
});

test("contract pharmacies page by status", async t => {
  const { api } = fixture(t);
  const active = await (await api("/hospitals/390174/contract-pharmacies?status=active&size=2")).json();
  assert.deepEqual(active.contract_pharmacies.map((c: { pharmacy: string }) => c.pharmacy), ["a", "b"]);
  const more = await (await api("/hospitals/390174/contract-pharmacies?status=active&size=2&after=" + encodeURIComponent(active.next_after))).json();
  assert.deepEqual(more.contract_pharmacies.map((c: { pharmacy: string }) => c.pharmacy), ["c"]);
  const all = await (await api("/340b/entities/DSH390174/contract-pharmacies")).json();
  assert.equal(all.contract_pharmacies.length, 5);
});

test("CSV pagination keeps the selected hospitals, entity or contract status across pages", async t => {
  const { api } = fixture(t);
  for (const [path, filter, expected] of [
    ["/hospitals", "type=acute&has=prices", "390111"],
    ["/hospitals/390174/contract-pharmacies", "status=active", "c"],
    ["/340b/entities/DSH390174/contract-pharmacies", "status=active", "c"],
  ] as const) {
    const route = path + "?" + filter + "&size=2";
    const first = await (await api(route)).json();
    const csv = await api(route + "&format=csv");
    assert.ok(first.next_after);
    assert.equal(csv.headers.get("X-Next-After"), first.next_after);
    assert.match(csv.headers.get("Access-Control-Expose-Headers")!, /Link, X-Next-After/);
    const link = new URL(/^<([^>]+)>; rel="next"$/.exec(csv.headers.get("Link")!)![1]);
    const jsonNext = new URL(first.next);
    jsonNext.searchParams.set("format", "csv");
    assert.equal(link.href, jsonNext.href);
    assert.equal(link.origin, origin);
    for (const [key, value] of new URLSearchParams(filter + "&size=2")) assert.equal(link.searchParams.get(key), value);
    const last = await api(link.pathname.slice("/api/data/v1".length) + link.search);
    assert.equal(last.status, 200);
    assert.match(last.headers.get("Content-Type")!, /text\/csv/);
    assert.equal(last.headers.get("Link"), null);
    assert.equal(last.headers.get("X-Next-After"), null);
    const lines = (await last.text()).trimEnd().split("\n");
    assert.equal(lines.length, 2);
    assert.equal(lines[0]!.trimEnd(), (await csv.text()).split("\n")[0]!.trimEnd());
    if (expected === "c") assert.match(lines[0]!, /dates_out_of_order,.*store_closed,/);
    if (expected === "c") assert.match(lines[1]!, /^"?c"?,.*active/);
    else assert.ok(lines[1]!.includes(expected));
  }
  for (const query of ["status=ended&after=active:a:ra", "status=active&status=ended",
    "status=active&after=active:a:ra&after=active:b:rb", "status=future&after=ended:d:rd&format=csv"]) {
    const bad = await api("/340b/entities/DSH390174/contract-pharmacies?" + query);
    assert.equal(bad.status, 400);
  }
});

test("340B overview, DSH, entities and events", async t => {
  const { api } = fixture(t);
  const overview = await (await api("/340b?county=Camden")).json();
  assert.deepEqual(overview.counties.map((c: { county_fips: string }) => c.county_fips), ["34007"]);
  assert.equal((await (await api("/340b/dsh")).json()).lanes.participating, 21);
  assert.equal((await (await api("/340b/entities/CH020070")).json()).name, "A health center");
  const audits = await (await api("/340b/events?kind=audit&size=2")).json();
  assert.deepEqual(audits.events.map((e: { date: string }) => e.date), ["2025-03-01", "2024-05-01"]);
  const older = await (await api("/340b/events?kind=audit&size=2&after=" + encodeURIComponent(audits.next_after))).json();
  assert.deepEqual(older.events.map((e: { date: string }) => e.date), ["2023-01-01"]);
  const phl = await (await api("/340b/events?county=Philadelphia")).json();
  assert.deepEqual(phl.events.map((e: { record_id: string }) => e.record_id), ["audit:2025-03-01:a1", "remedy:2023-01-15:r1", "audit:2023-01-01:a3"]);
  assert.equal((await api("/340b/events?kind=ceiling")).status, 400);
});

test("counties take a name or FIPS", async t => {
  const { api } = fixture(t);
  assert.equal((await (await api("/counties/philadelphia")).json()).fips, "42101");
  assert.equal((await (await api("/counties/42101")).json()).tag, "current");
  assert.equal((await (await api("/counties")).json()).counties.length, 9);
});

test("each answer reads about the rows it returns, and a cache hit reads the release row only", async t => {
  const { api, statements } = fixture(t);
  await api("/hospitals/390174");
  assert.equal(statements.length, 4); // release, direct miss, alias, card
  statements.length = 0;
  await api("/hospitals/facility:390174", true);
  assert.equal(statements.length, 2); // release, card
  statements.length = 0;
  await api("/hospitals/facility:390174", true);
  assert.equal(statements.length, 1);
  assert.match(statements[0].text, /commons_unified_release/);
  statements.length = 0;
  await api("/search?q=jefferson&size=1");
  assert.equal(statements.length, 2); // release and the name index: a full page of names skips the code index
  statements.length = 0;
  await api("/search?q=jefferson");
  assert.equal(statements.length, 3); // fewer names than asked for, so the code index fills the rest
  assert.match(statements[2].text, /commons_code_search/);
});

test("the unified layer answers 503 before it is loaded", async t => {
  const { api } = fixture(t, false);
  const response = await api("/hospitals/390174");
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "commons_unified_unavailable");
});

test("a dataset withdrawal takes effect even for warm search and resolve, before limiting results", async t => {
  const { api, sql } = fixture(t);
  sql.exec(`INSERT INTO datasets VALUES('regional:withdraw','Daisy','Publisher','https://example.org','','Cite','Notice','observations','2026-12-01',NULL,3,'r1');
    INSERT INTO commons_search VALUES('Daisy','Daisy',2,'dataset','regional:withdraw',NULL,1);
    INSERT INTO commons_search VALUES('Daisy','Daisy',2,'hospital','facility:310014','34007',0.1);`);
  const searches = ["/search?q=Daisy&kind=dataset", "/search?q=Daisy&size=1", "/search?q=Daisy&format=csv"];
  const resolver = "/resolve?id=REGIONAL:withdraw%20";
  for (const path of [...searches, resolver]) {
    const warm = await api(path, true);
    assert.equal(warm.status, 200);
    assert.equal(warm.headers.get("cache-control"), "no-store");
    assert.equal(warm.headers.get("cdn-cache-control"), "no-store");
    assert.match(await warm.text(), /regional:withdraw/);
  }
  sql.exec("DELETE FROM datasets WHERE id='regional:withdraw'");
  for (const cached of [true, false]) {
    for (const path of searches) {
      const result = await api(path, cached);
      assert.equal(result.status, 200);
      const body = await result.text();
      assert.doesNotMatch(body, /regional:withdraw/);
      if (!path.includes("kind=dataset")) assert.match(body, /facility:310014/);
    }
    assert.equal((await api(resolver, cached)).status, 404);
  }
});

test("340B events page by date across kinds and keep the cursor tied to filters and generation", async t => {
  const { api, sql } = fixture(t);
  const put = sql.prepare("INSERT INTO commons_entity_items VALUES(2,'340b','','events',?,?)");
  for (const [kind, date, record_id] of [
    ["policy", "2026-12-03", "latest"], ["audit", "2025", "fy"], ["disclosure", null, "undated"],
    ["disclosure", "2025", "year"], ["disclosure", "2025-10-04", "tie-a"], ["policy", "2025-10-04", "tie-b"],
  ]) put.run(`${kind}:${date ?? ""}:${record_id}`, body({ kind, date, record_id }));
  const expected = ["latest", "tie-b", "tie-a", "audit:2025-03-01:a1", "year", "fy", "audit:2024-05-01:a2",
    "remedy:2023-01-15:r1", "audit:2023-01-01:a3", "undated"];
  for (const size of [1, 3, 10]) {
    let path = "/340b/events?size=" + size;
    const ids: string[] = [];
    do {
      const page = await (await api(path)).json();
      assert.ok(page.events.length > 0 && page.events.length <= size);
      for (const row of page.events) {
        ids.push(row.record_id);
        if (row.record_id === "fy") assert.equal(row.date_precision, "fiscal_year");
        if (row.record_id === "year") assert.equal(row.date_precision, "year");
        if (row.record_id === "undated") assert.equal(row.date_precision, "unknown");
      }
      path = page.next?.slice((origin + "/api/data/v1").length) ?? "";
    } while (path && ids.length <= expected.length);
    assert.deepEqual(ids, expected);
    assert.equal(path, "");
  }
  const first = await (await api("/340b/events?kind=disclosure&size=1")).json();
  assert.equal(first.events[0].record_id, "tie-a");
  const after = encodeURIComponent(first.next_after);
  for (const params of ["kind=disclosure&after=remedy:2023-11-08", "kind=audit&after=" + after,
    "kind=disclosure&county=42091&after=" + after, "kind=disclosure&subject_id=facility:390329&after=" + after,
    "after=" + after, "kind=disclosure&kind=policy", "county=42091&county=42101", "subject_id=x&subject_id=y", "coumty=42091"]) {
    assert.equal((await api("/340b/events?" + params)).status, 400, params);
  }
  const csv = await api("/340b/events?kind=disclosure&format=csv&size=1");
  assert.equal(csv.headers.get("x-next-after"), first.next_after);
  assert.match(csv.headers.get("access-control-expose-headers")!, /Link/);
  const follow = new URL(/^<([^>]+)>; rel="next"$/.exec(csv.headers.get("link")!)![1]);
  assert.equal(follow.searchParams.get("format"), "csv");
  const text = await csv.text();
  assert.match(text, /date_precision,date_basis,scope,amount_kind/);
  assert.match(text, /tie-a/);
  assert.match(await (await api("/340b/events" + follow.search)).text(), /,year,/);
  sql.exec("UPDATE commons_unified_release SET generation=3, revision='other'");
  assert.equal((await api("/340b/events?kind=disclosure&after=" + after)).status, 400);
});


test("an identical restage issues fresh event cursors even after a cache hit", async t => {
  const { api, sql } = fixture(t);
  const path = "/340b/events?size=1";
  const initial = await api(path, true);
  assert.equal(initial.headers.get("cache-control"), "no-store");
  const old = await initial.json();
  assert.ok(old.next_after);
  const warm = await api(path, true);
  assert.equal(warm.headers.get("x-directory-cache"), "hit");
  assert.deepEqual(await warm.json(), old);
  sql.exec(`INSERT INTO commons_entity_items SELECT 3,kind,id,collection,key,body FROM commons_entity_items WHERE generation=2;
    UPDATE commons_unified_release SET generation=3;`);
  const fresh = await (await api(path, true)).json();
  assert.deepEqual(fresh.events, old.events);
  assert.notEqual(fresh.next_after, old.next_after);
  assert.equal((await api(old.next.slice((origin + "/api/data/v1").length), true)).status, 400);
  assert.equal((await api(fresh.next.slice((origin + "/api/data/v1").length), true)).status, 200);
});

test("escaped 340B event paths respect the same cursor and hospital membership cache rules", async t => {
  const { api } = fixture(t);
  for (const spelling of ["events", "%65vents", "even%74s"]) {
    for (const paired of [false, true]) {
      const path = "/340b/" + spelling + "?size=1" + (paired ? "&county=42101&subject_id=facility:390174" : "");
      for (const warm of [false, true]) {
        const result = await api(path, true);
        assert.equal(result.status, 200);
        assert.equal(result.headers.get("cache-control"), "no-store");
        assert.equal(result.headers.get("cdn-cache-control"), "no-store");
        assert.equal(result.headers.get("x-directory-cache") === "hit", warm && !paired);
      }
    }
  }
});

test("malformed encoded paths are client errors even when a cache is available", async t => {
  const { api } = fixture(t);
  for (const path of ["/340b/even%ts", "/340b/%C3%28", "/340b/entities/%", "/hospitals/%FF", "/counties/%E2"]) {
    const response = await api(path, true);
    assert.equal(response.status, 400, path);
    assert.equal((await response.json()).error, "invalid_query");
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("a legacy start date alone cannot resolve an issuer document tie", async t => {
  const { api, sql } = fixture(t);
  const put = sql.prepare("INSERT INTO commons_entity_items VALUES(2,'340b','','events',?,?)");
  for (const [id, basis] of [["old", undefined], ["new", "document date"]]) {
    put.run("disclosure:2024-02-02:" + id, body({
      kind: "disclosure", date: "2024-02-02", period_start: "2024-02-02", period_end: null, record_id: id, date_basis: basis,
    }));
  }
  const entries = await (await api("/340b/events?kind=disclosure")).json();
  assert.deepEqual(entries.events.map((r: { date_basis: string }) => r.date_basis), ["period start or document date", "document date"]);
});
