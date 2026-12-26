import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { gzipSync, gunzipSync, zstdCompressSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { hospitalPricesApi, hospitalPricesView, namedPriceFiles, priceRowAddress } from "../src/data/commons-hospital-prices";
import { shortcuts } from "../src/ingest/public-directory-shortcuts";
import { createHospitalPriceColumnReader, getHospitalPriceObject } from "../src/data/hospital-price-store";
import fieldsRelease from "../scripts/regional-data/hospital-full-prices/price-release.json";
import factsRelease from "../scripts/regional-data/hospital-full-prices/facts-release.json";
import type { Item } from "../src/data/hospital-price-rows";
import type { CommonsDb } from "../src/data/commons";
import worker from "../worker.js";

const sha = "a".repeat(64), url = "https://hospital.example/charges.csv";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const id = hash(url).slice(0, 16);
function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations-data/0003_reviewed_records.sql", "utf8"));
  db.exec(readFileSync("migrations-data/0009_code_meanings.sql", "utf8"));
  const d1 = { prepare(sql: string) {
    const all = (...args: unknown[]) => ({ results: db.prepare(sql).all(...args as never[]) });
    return { all: async () => all(), bind: (...args: unknown[]) => ({ all: async () => all(...args) }) };
  } } as CommonsDb;
  db.prepare("INSERT INTO commons_sources VALUES('hospital-prices','hospital','Hospital','Files',?,?,NULL,'2026-12-02','r',1,1)").run(url,url);
  const locations = [{ location: "A campus", county_fips: "42101", source_page: "https://hospital.example/patient-prices" }, { location: "B campus", county_fips: "34007" }];
  db.prepare("INSERT INTO commons_records VALUES('r','hospital-prices','hospital','price-file:a','hospital_price_file','hospital-price-file',NULL,NULL,NULL,'reported','file',?,'published file',?)")
    .run(url, JSON.stringify({ locations, mrf_url: url, sha256: sha, full_price_status: "indexed", index_url: "https://hospital.example/index" }));
  const objects = new Map<string, Uint8Array>(), calls: string[] = [];
  const set = (k: string, data: unknown) => objects.set("hospital-prices/v1/files/" + sha + "/" + k + ".json.gz", gzipSync(JSON.stringify(data)));
  const columns = ["Description", "Code|1", "Code|1|Type", "Standard_Charge|Gross", "Standard_Charge|Discounted_Cash", "Payer_Name", "Plan_Name", "Standard_Charge|Negotiated_Dollar"];
  const meta = { sha256: sha, projection: "hospital-price-fields-v1", format: "csv", row_count: 4, shard_count: 3, uncoded_count: 1, code_count: 2, code_page_count: 1,
    index_buckets: [hash("0450").slice(0, 2)], columns, metadata: { columns: [], values: [] } };
  set("meta", meta);
  set("codes-page/000000", { codes: [["0450", 2],["051", 1]] });
  set("codes/" + hash("0450").slice(0, 2), { codes: { "0450": { count: 2, shards: [[0,0],[2,2]] } } });
  set("uncoded", { count: 1, shards: [[1,1]] });
  const charge = ["Consult <urgent>", "0450", "RC", "85.23", "0", "Payer <urgent>", "Silver", "7.89"];
  set("rows/000000", { rows: [{ n: 4, c: [["051","LAB"],["0450","RC"]], v: charge }] });
  set("rows/000001", { rows: [{ n: 5, c: [], v: ["Uncoded item"] }] });
  set("rows/000002", { rows: [{ n: 6, c: [["0450","RC"]], v: charge },{ n: 7, c: [["051","LAB"]], v: charge }] });
  const get = async (k: string) => { calls.push(k); return objects.get(k) ?? null; };
  const query = (p: Record<string,string>) => hospitalPricesApi(d1, new URLSearchParams(p), get);
  const view = (p: Record<string,string>) => hospitalPricesView(d1, new URLSearchParams(p), get);
  return { db, d1, query, view, calls, set, meta, objects };
}

test("one keyed query resolves a current file and its drug link, without re-reading the catalog on overload", async t => {
  const { db, d1, query, view, calls } = fixture();
  t.after(() => db.close());
  const args = { file: id, code: "0450", record: "4", shard: "0" };
  const original = await (await query(args)).json();
  db.exec(readFileSync("migrations-data/0015_code_price_links.sql", "utf8"));
  db.prepare("INSERT INTO code_price_link_builds VALUES(1,?,'2026-12-21',1,1,1,1)").run(sha);
  db.prepare("INSERT INTO code_price_link_release VALUES(1,1,?,'2026-12-21')").run(sha);
  db.prepare("INSERT INTO code_price_files VALUES(1,?,?,'hospital','r')").run(id, sha);
  db.exec("INSERT INTO code_meaning_release VALUES(1,1,'revision','2026-12-21','{}')");
  db.prepare("INSERT INTO drug_price_files VALUES(1,'J9271',?,'{}')").run(id);
  const prepare = d1.prepare.bind(d1);
  const reads: string[] = [];
  d1.prepare = sql => { reads.push(sql); return prepare(sql); };
  const result = await query(args);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), original);
  assert.equal(reads.length, 1);
  assert.doesNotMatch(reads[0]!, /drug_price_files/);
  assert.match((await view(args)).content, /Drug prices vs. Medicare/);
  assert.equal(reads.length, 2);
  db.exec("UPDATE code_meaning_release SET generation=2");
  assert.doesNotMatch((await view(args)).content, /Drug prices vs. Medicare/);
  assert.equal(reads.length, 3);
  calls.length = 0;
  assert.equal((await query({ ...args, county: "34015" })).status, 404);
  assert.equal((await query({ ...args, sha256: "b".repeat(64) })).status, 409);
  db.exec("UPDATE commons_sources SET active=0");
  assert.equal((await query(args)).status, 404);
  let attempts = 0;
  d1.prepare = () => { attempts++; throw new Error("D1_ERROR: overloaded"); };
  assert.equal((await view(args)).status, 503);
  assert.equal(attempts, 1);
  assert.equal(calls.length, 0);
});

test("file search matches the JSON directory without reading any price shards", async t => {
  const { db, query, view, calls } = fixture();
  t.after(() => db.close());
  const params = { county: "34007", q: "B campus", access: "indexed" };
  const listing = await view(params);
  assert.equal(listing.status, 200);
  assert.match(listing.content, /1 publisher file in Camden County/);
  assert.match(listing.content, /hospital-prices\?county=34007&amp;q=B\+campus&amp;access=indexed/);
  assert.equal((await (await query(params)).json()).files.length, 1);
  assert.equal((await (await query({ ...params, access: "publisher" })).json()).files.length, 0);
  assert.equal((await query({ access: "unknown" })).status, 400);
  const empty = await view({ q: "<script>" });
  assert.match(empty.content, /No files match/);
  assert.doesNotMatch(empty.content, /<script>/);
  assert.equal(calls.length, 0);
});

test("full price files preserve shared scopes, all codes, sparse shard pagination, published price fields and active holds", async (t) => {
  const { db, d1, query, view, calls } = fixture(); t.after(() => db.close());
  assert.equal((await (await query({county:"34007"})).json()).files[0].locations.length,2);
  assert.equal((await (await query({county:"34015"})).json()).files.length,0);
  assert.equal((await query({file:id,sha256:"b".repeat(64)})).status,409);
  assert.deepEqual(calls,[]);
  assert.equal((await query({code:"0450"})).status,400);
  assert.equal((await query({file:id,code:" "})).status,400);
  const codes = await (await query({file:id,browse:"codes"})).json();
  assert.deepEqual(codes.codes,[["0450",2],["051",1]]);
  const page = await (await query({file:id,code:"0450"})).json();
  const listing = (await view({file:id,code:"0450"})).content;
  assert.match(listing, /id="price-results"/);
  assert.match(listing, /2 matching source items/);
  assert.match(listing, /view=codes&amp;code=0450">Search billing codes/);
  assert.match(listing, new RegExp(`\\?view=prices&amp;file=${id}&amp;sha256=${sha}&amp;record=6&amp;shard=2">CSV record 6`));
  assert.doesNotMatch(listing, /Next price items/);
  assert.equal(page.matches,2);assert.equal(page.rows[0].n,4);assert.equal(page.rows[0].c[1][0],"0450");
  assert.equal(page.next, null);
  assert.deepEqual(page.rows.map((r: { n: number; shard: number }) => [r.n,r.shard]), [[4,0],[6,2]]);
  const one = await (await query({file:id,code:"0450",size:"1"})).json();
  assert.match(one.next,/shard=2/);
  assert.match((await view({file:id,code:"0450",size:"1"})).content, /#price-results">Next price items/);
  assert.match(one.next,new RegExp("sha256="+sha));
  const next = Object.fromEntries(new URL(one.next,"https://example.org").searchParams);
  const more = await (await query(next)).json();
  assert.equal(more.rows[0].n,6);assert.equal(more.next,null);
  const uncoded = await (await query({file:id,uncoded:"1"})).json();
  assert.equal(uncoded.rows[0].n,5);assert.deepEqual(uncoded.rows[0].c,[]);
  assert.equal((await query({file:id,code:"0450",uncoded:"1"})).status,400);
  const detail = (await view({file:id,shard:"0",record:"4"})).content;
  assert.match(detail, /<table class="data-table payer-table"><thead>.*?<th scope="row">Payer &lt;urgent&gt;<\/th>/s);
  assert.match(detail,/Payer &lt;urgent&gt;/);assert.match(detail,/Silver/);assert.match(detail,/7\.89/);assert.match(detail,/Discounted cash price \(USD\)<\/dt><dd><data value="0">\$0\.00</);
  const env = {DIRECTORY_PUBLIC_ENABLED:"true",VALLEY_DATA_DB:d1};
  const routed = await worker.fetch(new Request("https://thevalleydesk.org/api/data/v1/hospital-prices"),env,{});
  assert.equal((await routed.json()).files.length,1);assert.equal(routed.headers.get("cache-control"),"no-store");
  const html = await worker.fetch(new Request("https://thevalleydesk.org/discover/data?view=prices"),env,{});
  assert.equal(html.status,200);assert.match(await html.text(),/<h1>Hospital price files/);
  db.exec("UPDATE commons_records SET fields=json_set(fields,'$.full_price_status','lookup_only','$.full_price_reason','Use publisher lookup','$.full_price_evidence_url','https://hospital.example/terms','$.file_county_fips','42101')");calls.length=0;
  const held = await view({file:id});
  assert.match(held.content,/Use publisher lookup/);assert.match(held.content,/hospital.example\/terms/);
  assert.match(held.content,/patient-prices/);
  assert.deepEqual((await (await query({})).json()).files[0].counties,["42101"]);
  assert.equal((await query({file:id,code:"0450"})).status,404);assert.deepEqual(calls,[]);
  db.exec("UPDATE commons_records SET fields=json_set(fields,'$.full_price_lookup_url','https://hospital.example/patient-lookup')");
  const restricted = (await view({file:id})).content;
  const directory = (await view({})).content;
  assert.match(directory,/Download file directory \(JSON\)/);
  assert.match(directory, /<span>Publisher lookup<\/span>/);
  assert.doesNotMatch(directory, /Update date unavailable/);
  assert.match(directory,/patient-lookup" rel="noreferrer">Open publisher lookup/);
  assert.doesNotMatch(directory,/hospital.example\/(charges|patient-prices|index)/);
  assert.match(restricted,/patient-lookup/);assert.match(restricted,/hospital.example\/terms/);
  assert.doesNotMatch(restricted,/hospital.example\/(charges|patient-prices|index)/);
  const restrictedFile=(await (await query({})).json()).files[0];
  assert.equal(restrictedFile.mrf_url,null);assert.equal(restrictedFile.locations[0].source_page,undefined);
  db.exec("UPDATE commons_records SET fields=json_set(fields,'$.full_price_lookup_url','https://hospital.example/')");
  for (const page of [await view({file:id}), await view({})]) {
    assert.match(page.content, /hospital\.example\/" rel="noreferrer">Hospital homepage/);
    assert.doesNotMatch(page.content, /Open publisher lookup|Hospital price lookup|hospital\.example\/(charges|patient-prices|index)/);
  }
  db.exec("UPDATE commons_sources SET active=0");calls.length=0;
  assert.equal((await query({file:id,code:"0450"})).status,404);assert.deepEqual(calls,[]);
});

test("grouped code pages keep source cursors, verify membership and fall back to pinned rows", async t => {
  const { db,query,calls,set,objects } = fixture();
  t.after(() => db.close());
  const bucket = hash("0450").slice(0,2);
  const folder = "groups/" + bucket;
  const item = (n: number) => ({n,c:[["0450","RC"],["0450","other"]],v:["$12.0345",String(n)]});
  const groups = [[0,item(4)],[2,item(6)],[2,item(7)]];
  set("codes/" + bucket, { codes: { "0450": { count: 3, shards: [[0,0],[2,2]] } } });
  set("rows/000000", {rows:[item(4)]});
  set("rows/000002", {rows:[item(6),item(7)]});
  set(folder, {"0450":1});
  set(folder+"/000001", {"0450":groups});
  const start = {file:id,county:"34007",code:"0450",size:"2"};
  const page = await (await query(start)).json();
  assert.deepEqual(page.rows,[{...item(4),shard:0},{...item(6),shard:2}]);
  assert.ok(!calls.some(k=>k.includes("/rows/")));
  calls.length = 0;
  const single = await (await query({...start,size:"1"})).json();
  assert.deepEqual(single.rows,[{...item(4),shard:0}]);
  assert.ok(!calls.some(k=>k.includes("/groups/")));
  assert.equal(calls.filter(k=>k.includes("/rows/")).length,1);
  const resume = Object.fromEntries(new URL(single.next,"https://example.org").searchParams);
  assert.deepEqual(resume,{...start,size:"1",sha256:sha,browse:"rows",shard:"2",offset:"0"});
  assert.deepEqual((await (await query({...resume,size:"2"})).json()).rows,
    [{...item(6),shard:2},{...item(7),shard:2}]);
  const next = Object.fromEntries(new URL(page.next,"https://example.org").searchParams);
  assert.deepEqual(next,{...start,sha256:sha,browse:"rows",shard:"2",offset:"1"});
  assert.equal((await query({...start,shard:"2",offset:"2"})).status,404);
  // Detail must read the source, even if the search used the grouped projection.
  const detail = await (await query({...start,shard:"2",record:"6"})).json();
  assert.deepEqual(detail.rows,[item(6)]);
  assert.ok(calls.at(-1)?.endsWith("rows/000002.json.gz"));
  const legacy = {...start,shard:String(page.shard),record:"6"};
  assert.deepEqual(await (await query(legacy)).json(),detail);
  assert.equal(detail.shard,2);
  assert.equal((await query({...legacy,record:"5"})).status,404);
  for (const wrong of [groups.slice(1),groups.slice().reverse(),[[0,item(4)],[1,item(6)],[2,item(7)]],
      [[0,item(4)],[2,item(6)],[2,{...item(7),c:[["other",null]]}]]]) {
    set(folder+"/000001",{"0450":wrong});
    calls.length = 0;
    assert.deepEqual(await (await query(start)).json(),page);
    assert.ok(calls.some(k=>k.includes("/rows/")));
  }
  objects.delete("hospital-prices/v1/files/"+sha+"/"+folder+".json.gz");
  assert.deepEqual(await (await query(legacy)).json(),detail);
  const tail = await (await query(next)).json();
  assert.deepEqual(tail.rows,[{...item(7),shard:2}]);
  assert.equal(tail.next,null);
  objects.delete("hospital-prices/v1/files/"+sha+"/rows/000002.json.gz");
  assert.equal((await query(start)).status,503,"missing later shard must not look like a complete page");
});

test("a legacy page locator still opens row 50 if the private index is disabled between requests", async t => {
  const { db,query,calls,set,meta } = fixture();
  t.after(() => db.close());
  set("meta",{...meta,uncoded_count:0,row_count:51,shard_count:51});
  set("codes/"+hash("0450").slice(0,2),{codes:{"0450":{count:51,shards:[[0,50]]}}});
  for(let i=0;i<51;i++) set("rows/"+String(i).padStart(6,"0"),{rows:[{n:i,c:[["0450","RC"]],v:[]}]});
  const request={file:id,code:"0450",shard:"0",record:"49"};
  const record=await (await query(request)).json();
  assert.equal(record.shard,49);
  assert.equal(record.rows[0].n,49);
  assert.ok(calls.filter(k=>k.includes("/rows/")).length<=7);
  assert.equal((await query({...request,record:"50"})).status,404);
});

test("a price row has one address, and its earlier addresses lead there without a read", async t => {
  const { db, d1, query, view, calls } = fixture();
  t.after(() => db.close());
  const origin = "https://thevalleydesk.org", page = "/discover/data", api = "/api/data/v1/hospital-prices";
  const row = `file=${id}&sha256=${sha}&record=6&shard=2`;
  let reads = 0;
  const env = { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: { prepare(sql: string) { reads++; return d1.prepare(sql); } } };
  const open = (path: string, method = "GET") => worker.fetch(new Request(origin + path, { method }), env, {});
  for (const extra of ["code=0450", "browse=rows", "browse=rows&code=0450", "uncoded=1", "code=0450&county=34007", "size=12&offset=0&browse=rows"]) {
    for (const [path, to] of [[`${page}?view=prices&${extra}&${row}`, `${page}?view=prices&${row}`], [`${api}?${extra}&${row}`, `${api}?${row}`]]) {
      for (const method of ["GET", "HEAD"]) {
        const moved = await open(path!, method);
        assert.equal(moved.status, 301, path);
        assert.equal(new URL(moved.headers.get("location")!, origin).href, origin + to);
      }
    }
  }
  assert.equal(reads, 0);
  assert.equal((await open(`${api}?code=0450&${row}`)).headers.get("access-control-allow-origin"), "*");
  // Parameter order does not matter, and the reader's place within the row is kept.
  assert.equal((await open(`${page}?code=0450&shard=2&record=6&payer_page=1&variant=3&sha256=${sha}&file=${id}&view=prices`)).headers.get("location"),
    `${page}?view=prices&${row}&variant=3&payer_page=1`);
  // The row's own address, lists, and requests that do not name one exact row are answered as before.
  for (const path of [`${page}?view=prices&${row}`, `${page}?view=prices&file=${id}&code=0450`, `${page}?view=prices&${row}&code=0450&uncoded=1`,
    `${page}?view=prices&${row}&browse=codes`, `${page}?view=prices&file=${id}&code=0450&record=6&shard=2`, `${page}?view=prices&code=0450&${row.replace("record=6", "record=06")}`,
    `${page}?view=codes&code=0450&${row}`, `${api}?file=${id}&sha256=${sha}&code=0450&browse=rows&shard=2&offset=0`]) {
    assert.notEqual((await open(path)).status, 301, path);
  }

  const own = { file: id, sha256: sha, record: "6", shard: "2" };
  const found = await (await query(own)).json();
  assert.equal(found.rows[0].n, 6);
  // An early link paired the row with the shard its list started on.
  calls.length = 0;
  const early = await (await query({ ...own, shard: "0" })).json();
  assert.deepEqual([early.rows, early.shard], [found.rows, 2]);
  assert.ok(calls.filter(k => k.includes("/rows/")).length <= 3);
  assert.equal((await query({ ...own, shard: "0", record: "8" })).status, 404);
  assert.equal((await query({ ...own, record: "4" })).status, 404);

  // Every link to a row, from every list, is that address. Its JSON is offered by a button.
  const detail = (await view(own)).content;
  for (const content of [detail, ...await Promise.all([{ code: "0450" }, { browse: "rows" }, { code: "0450", county: "34007" }].map(async p => (await view({ file: id, ...p })).content))]) {
    for (const [, href] of content.matchAll(/href="([^"]*record=[^"]*)"/g)) {
      assert.match(href!, new RegExp(`^/discover/data\\?view=prices&amp;file=${id}&amp;sha256=${sha}&amp;record=\\d+&amp;shard=\\d+$`));
    }
  }
  assert.doesNotMatch(detail, /href="\/api\/data\/v1\/hospital-prices/);
  const form = detail.match(/<form class="row-json" action="([^"]+)">(.*?)<\/form>/s)!;
  const fields = new URLSearchParams([...form[2]!.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map(m => [m[1]!, m[2]!]));
  assert.equal(form[1] + "?" + fields, `${api}?${row}`);
});

test("a known code bucket can load during metadata validation, but cannot authorize a detail", { timeout: 2000 }, async t => {
  const { db, d1, query, calls, objects, meta, set } = fixture();
  t.after(() => db.close());
  const params = { file: id, code: "0450", shard: "2", record: "6" };
  const expected = await (await query(params)).json();
  let openedCode: () => void;
  const codeStarted = new Promise<void>(resolve => { openedCode = resolve; });
  let finishMeta: () => void;
  const releaseMeta = new Promise<void>(resolve => { finishMeta = resolve; });
  let rowReads = 0;
  const request = hospitalPricesApi(d1, new URLSearchParams(params), async key => {
    if (key.endsWith("/meta.json.gz")) await releaseMeta;
    if (key.includes("/codes/")) openedCode();
    if (key.includes("/rows/")) rowReads++;
    return objects.get(key) ?? null;
  });
  await codeStarted;
  assert.equal(rowReads, 0);
  finishMeta!();
  const response = await request;
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), expected);
  assert.equal(rowReads, 1);

  // The newer valid metadata can omit a bucket even if the old bucket is readable.
  set("meta", { ...meta, index_buckets: [] });
  assert.equal((await query(params)).status, 404);
  set("meta", { ...meta, sha256: "b".repeat(64) });
  assert.equal((await query(params)).status, 503);
  set("meta", meta);
  assert.equal((await query(params)).status, 200);
  const codePath = "codes/" + hash(params.code).slice(0, 2);
  const codeKey = "hospital-prices/v1/files/" + sha + "/" + codePath + ".json.gz";
  set(codePath, null);
  calls.length = 0;
  assert.equal((await query(params)).status, 404);
  assert.equal(calls.filter(key => key === codeKey).length, 1);
  objects.set(codeKey, new Uint8Array([0, 1, 2]));
  assert.equal((await query(params)).status, 503);
  db.exec("UPDATE commons_sources SET active=0");
  const held = await hospitalPricesApi(d1, new URLSearchParams(params), async () => assert.fail("read a withdrawn file"));
  assert.equal(held.status, 404);
});

test("overlapping detail reads report the remaining stage in either completion order", { timeout: 2000 }, async t => {
  const { db, d1, query, objects } = fixture();
  t.after(() => db.close());
  const params = { file: id, code: "0450", shard: "2", record: "6" };
  assert.equal((await query(params)).status, 200);
  for (const pending of ["metadata", "codes"]) {
    const codeStarted = Promise.withResolvers<void>();
    const pendingStage = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let stage = "handler", rowReads = 0;
    const trace = {
      get stage() { return stage; },
      set stage(value) {
        stage = value;
        if (value === pending) pendingStage.resolve();
      },
      dataRowsRead: 0, dataQueries: 0, dataFailures: 0, dataWaiting: 0, dataSlowestMs: 0,
      dataSlowestRunMs: 0, dataFaults: {}, retries: 0, attempts: [],
    };
    d1.prices = { trace };
    const request = hospitalPricesApi(d1, new URLSearchParams(params), async key => {
      const kind = key.endsWith("/meta.json.gz") ? "metadata" : key.includes("/codes/") ? "codes" : "rows";
      if (kind === "rows") rowReads++;
      if (kind === "codes") codeStarted.resolve();
      if (kind === "metadata") await codeStarted.promise;
      if (kind === pending) await finish.promise;
      trace.stage = "decode_" + kind;
      return objects.get(key) ?? null;
    });
    await pendingStage.promise;
    assert.equal(trace.stage, pending);
    assert.equal(rowReads, 0);
    finish.resolve();
    assert.equal((await request).status, 200);
    assert.equal(rowReads, 1);
  }
});

test("unprovisioned group releases never probe the private bucket", async () => {
  let reads = 0;
  const bucket = { async get() { reads++; return null; } };
  const key = "hospital-prices/v1/files/"+sha+"/groups/00.json.gz";
  for (const groupRelease of [undefined,"stale"]) {
    assert.equal(await getHospitalPriceObject(key,{bucket,groupRelease}),null);
  }
  assert.equal(reads,0);
});

test("sparse fallback bounds reads and preserves code and uncoded cursors without overlaps", async t => {
  const { db,query,calls,set,meta } = fixture();
  t.after(() => db.close());
  const posting = {count:13,shards:[[0,12]]};
  set("meta",{...meta,uncoded_count:13,row_count:26,shard_count:13});
  set("codes/"+hash("0450").slice(0,2),{codes:{"0450":posting}});
  set("uncoded",posting);
  for(let i=0;i<13;i++) set("rows/"+String(i).padStart(6,"0"),{rows:[
    {n:2*i,c:[["0450","RC"]],v:[]},{n:2*i+1,c:[],v:[]},
  ]});
  for(const field of ["code","uncoded"]) {
    calls.length=0;
    const page=await (await query({file:id,[field]:field==="code"?"0450":"1",size:"50"})).json();
    assert.equal(page.rows.length,12);
    assert.equal(calls.filter(k=>k.includes("/rows/")).length,12);
    const next=Object.fromEntries(new URL(page.next,"https://example.org").searchParams);
    assert.equal(next.shard,"12");
    const tail=await (await query(next)).json();
    assert.equal(tail.next,null);
    assert.deepEqual([...page.rows,...tail.rows].map(r=>r.n),Array.from({length:13},(_,i)=>2*i+Number(field==="uncoded")));
  }
});

test("JSON pricing preserves decimal text, multiple variants and all payer pages; absent and interrupted storage remain distinct", async (t) => {
  const { db,d1,query,view,set,meta,objects } = fixture();t.after(()=>db.close());
  const payers=Array.from({length:16},(_,i)=>({payer_name:"Payer "+i,plan_name:"Plan",standard_charge_algorithm:"Contracted base × 0.75"}));
  const text='{"billing_class":"facility","standard_charges":[{"gross_charge":"123456789.0123456789","discounted_cash":0,"payers_information":[]},{"setting":"outpatient","payers_information":'+JSON.stringify(payers)+'}]}';
  set("meta",{...meta,format:"json",columns:null});set("rows/000000",{rows:[{n:0,c:[["0450","RC"]],v:text}]});
  assert.equal((await (await query({file:id,record:"0",shard:"0"})).json()).rows[0].v,text);
  const charges = (await view({file:id,record:"0"})).content;
  assert.match(charges, /<data value="123456789\.0123456789">\$123,456,789\.0123456789<\/data>/);
  assert.match(charges, /<data value="0">\$0\.00<\/data>/);
  const first = (await view({file:id,county:"34007",code:"0450",record:"0",variant:"1"})).content;
  // A row's forms and payer pages stay on its one address.
  assert.doesNotMatch(first, /type="hidden" name="(code|browse)"/);
  assert.doesNotMatch(first, /county=34007[^"]*record=/);
  assert.match(first, /href="#payer-rates">Payer rates \(16\)/);
  assert.match(first, /id="payer-rates"/);
  assert.match(first, new RegExp(`\\?view=prices&amp;file=${id}&amp;sha256=${sha}&amp;record=0&amp;shard=0&amp;variant=1&amp;payer_page=1#payer-rates">Next payer rates`));
  const last=(await view({file:id,code:"0450",record:"0",variant:"1",payer_page:"1"})).content;
  assert.match(last, /shard=0&amp;variant=1&amp;payer_page=0#payer-rates">Previous payer rates/);
  assert.match(last,/Payer 15/);assert.match(last,/Contracted base/);assert.doesNotMatch(last,/Payer 14/);
  assert.equal((await query({file:id,code:"MISSING"})).status,200);
  const unavailable=await hospitalPricesApi(d1,new URLSearchParams({file:id,code:"0450"}),async()=>{throw Error("network")});
  assert.equal(unavailable.status,503);
  set("meta",{...meta,projection:"raw-input"});
  assert.equal((await query({file:id})).status,503);
  set("meta",{...meta,sha256:"0".repeat(64)});
  assert.equal((await query({file:id})).status,503);
  objects.clear();
  assert.match((await view({file:id})).content,/Original price file/);
  assert.equal((await query({file:id,code:"0450"})).status,503);
});


test("legacy Eagleville columns expose gross, self-pay and each named payer or county program", async (t) => {
  const {db,view,set,meta}=fixture();t.after(()=>db.close());
  const columns=["CHARGE CODE/PACKAGE","Type","GROSS CHARGES","SELF PAY CASH PRICE","MIN NEGOTIATED RATE","MAX NEGOTIATED RATE","County Program"];
  set("meta",{...meta,format:"csv",layout:"eagleville-charges",columns});
  set("rows/000000",{rows:[{n:2,c:[["140000","CHARGE CODE/PACKAGE"]],v:["140000","400","750","525","519.75","1032","528.00"]}]});
  const row=(await view({file:id,record:"2"})).content;
  assert.match(row,/Gross charge \(USD\)<\/dt><dd><data value="750">\$750\.00</);
  assert.match(row,/Discounted cash price \(USD\)<\/dt><dd><data value="525">\$525\.00</);
  assert.match(row,/County Program/);assert.match(row,/528.00/);
});


test("standardized downloads keep independent hospital and campus scope and honor source holds", async (t) => {
  const {db,d1,view}=fixture();t.after(()=>db.close());
  db.prepare("INSERT INTO commons_sources VALUES('hospital-price-extracts','cc0','Hospital Ledger','Extracts',?,?,NULL,'2026-12-02','r',2,1)").run(url,url);
  const add=db.prepare("INSERT INTO commons_records VALUES(?,'hospital-price-extracts','cc0',?,'facility','hospital-price-extract-inventory',NULL,NULL,'42101','reported','inventory',?,'standardized data',?)");
  function extract(key:string,original:string,scope:string) {
    add.run('inventory:'+key,'facility:'+key,url,JSON.stringify({file_scope_name:scope,standardized_item_count:5,selected_item_count:2,full_extract_url:'https://assets.example/'+key+'.jsonl.gz',hospital_source_url:original}));
  }
  extract('001',url,'Matching hospital');extract('002','https://old.example/file','Verified campus');
  extract('003','https://other.example/file','Other hospital');
  db.exec("CREATE TABLE hospital_coverage_sites(domains TEXT)");
  db.prepare("INSERT INTO hospital_coverage_sites VALUES(?)").run(JSON.stringify({prices:{matches:[
    {source_id:"hospital-price-corpus",subject_id:"price-file:"+id},{source_id:"cc0",subject_id:"facility:002"}
  ]}}));
  const catalog=(await view({})).content;
  assert.match(catalog,/Hospital Ledger standardized prices \(CC0\)/);assert.match(catalog,/standardized downloads \(3\)/i);assert.match(catalog,/track=hospital-price-extracts/);
  const prepare = d1.prepare.bind(d1);
  let inventoryReads = 0;
  d1.prepare = sql => {
    if (sql.includes("hospital-price-extract-inventory")) inventoryReads++;
    return prepare(sql);
  };
  const named = (await view({ q: "A campus" })).content;
  const filtered = (await view({ access: "indexed", county: "42101" })).content;
  const missing = (await view({ q: "No such listing" })).content;
  assert.match(named, /href="\/discover\/data\?view=prices#standardized">All standardized downloads/);
  assert.match(filtered, /view=prices&amp;county=42101#standardized">Downloads for Philadelphia County, PA/);
  assert.match(missing, /No files match/);
  assert.doesNotMatch(named + filtered + missing, /assets.example|Download JSONL|Other hospital/);
  assert.equal(inventoryReads, 0);
  assert.match((await view({ county: "42101" })).content, /id="standardized".*?Standardized downloads \(3\)/s);
  assert.equal(inventoryReads, 1);
  assert.match((await view({ county: "34007" })).content, /id="standardized".*?No standardized downloads are available in this county/s);
  assert.match((await view({ county: "34007", file: id })).content, /matching sites across the file/);
  const page=(await view({file:id})).content;
  assert.match(page,/assets.example\/001.jsonl.gz/);assert.match(page,/Verified campus/);
  assert.doesNotMatch(page,/assets.example\/003.jsonl.gz/);
  assert.match(page,/subject_id=facility%3A002/);assert.match(page,/record_type=hospital-price-extract-item/);
  db.exec("UPDATE commons_sources SET active=0 WHERE source_id='cc0'");
  assert.doesNotMatch((await view({file:id})).content,/Hospital Ledger standardized prices|assets.example/);
  const withheld = (await view({})).content;
  assert.match(withheld, /id="standardized"><p>No standardized downloads are available/);
  assert.doesNotMatch(withheld, /assets.example/);
});


test("county browsing uses named campuses while retaining unknown file-wide geography", async (t) => {
  const {db,query,view}=fixture();t.after(()=>db.close());
  const westGrove={location:"ChristianaCare Hospital, West Grove",county_fips:"42029"};
  const aston={location:"ChristianaCare Aston Campus",county_fips:"42045"};
  const update=(locations:typeof westGrove[])=>db.prepare("UPDATE commons_records SET fields=json_set(fields,'$.locations',json(?),'$.file_county_fips',json('[]'))").run(JSON.stringify(locations));
  update([westGrove,aston]);
  for(const county of ["42029","42045"]) {
    const file=(await (await query({county})).json()).files[0];
    assert.deepEqual(file.counties,["42029","42045"]);assert.deepEqual(file.location_counties,["42029","42045"]);
    assert.deepEqual(file.file_county_fips,[]);assert.match((await view({county})).content,/Chester, Delaware/);
  }
  update([{location:"Listed network site",county_fips:"42101"}]);
  assert.deepEqual((await (await query({county:"42045"})).json()).files,[]);
  assert.deepEqual((await (await query({county:"42101"})).json()).files[0].file_county_fips,[]);
  assert.match((await view({file:id})).content,/full file’s geographic extent is unassigned/);
});

test("a replaced file URL still resolves its old listing ID with the same revision and visibility checks", async t => {
  const { db, query, calls } = fixture();
  t.after(() => db.close());
  const old = "https://hospital.example/old.csv";
  const prior = hash(old).slice(0, 16);
  db.prepare("UPDATE commons_records SET fields=json_set(fields,'$.prior_index_file_url',?)").run(old);
  assert.equal((await query({file:prior,sha256:"b".repeat(64)})).status,409);
  assert.equal((await query({file:prior,county:"34015"})).status,404);
  assert.deepEqual(calls,[]);
  assert.equal((await (await query({file:prior,sha256:sha})).json()).file.id,id);
  db.exec("UPDATE commons_sources SET active=0");
  assert.equal((await query({file:prior})).status,404);
});

test("facts-only price files verify projection and label conditional amounts without serving the original", async (t) => {
  const { db, query, view, meta, set } = fixture();
  t.after(() => db.close());
  db.exec("UPDATE commons_records SET fields=json_set(fields,'$.price_projection','hospital-price-facts-v1')");
  assert.equal((await query({ file: id })).status, 503);
  set("meta", { ...meta, projection: "hospital-price-facts-v1",
    columns: ["standard_charge|A|Plan|negotiated_dollar", "standard_charge|A|Plan|formula_required"] });
  set("rows/000000", { rows: [{ n: 4, c: [["0450", "RC"]], v: ["41.75", "yes"] }] });
  const result = await (await query({ file: id, code: "0450" })).json();
  assert.equal(result.file.mrf_url, null);
  assert.equal(result.summary.projection, "hospital-price-facts-v1");
  assert.deepEqual(result.rows[0].v, ["41.75", "yes"]);
  const page = await view({ file: id, browse: "rows" });
  assert.match(page.content, /Negotiated \(conditional\)<\/span> <b><data value="41\.75">\$41\.75<\/data><\/b>/);
  assert.match(page.content, /<details class="methods"><summary>Sources and methods<\/summary>.*?payment terms.*?<\/details>/s);
  assert.doesNotMatch(page.content, /Price facts only/);
  assert.doesNotMatch(page.content, /Original price file/);
  assert.match((await view({ file: id, record: "4" })).content, /Depends on a formula/);
});

test("price tables show repeated payer labels once and keep different plans distinct", async (t) => {
  const { db, view, meta, set } = fixture();
  t.after(() => db.close());
  set("meta", { ...meta, columns: [
    "standard_charge|Alpha|Alpha|negotiated_dollar", "standard_charge|Alpha|Gold|negotiated_percentage",
  ] });
  set("rows/000000", { rows: [{ n: 4, c: [["0450", "RC"]], v: ["1234.567", "75"] }] });
  const { content } = await view({ file: id, record: "4" });
  assert.match(content, /<th scope="row">Alpha<\/th><td class="num"><data value="1234\.567">\$1,234\.567<\/data><\/td><td class="num">—<\/td>/);
  assert.match(content, /<th scope="row">Alpha · Gold<\/th><td class="num">—<\/td><td class="num">75<\/td>/);
});

test("a local label can still be searched by its original value", async (t) => {
  const { db, query, set, meta } = fixture();
  t.after(() => db.close());
  db.exec("UPDATE commons_records SET fields=json_set(fields,'$.price_projection','hospital-price-facts-v1')");
  const code = "TVD-LOCAL-" + hash("Example local service").slice(0, 16);
  const bucket = hash(code).slice(0, 2);
  set("meta", { ...meta, projection: "hospital-price-facts-v1", local_label_rows: 1, index_buckets: [bucket] });
  set("codes/" + bucket, { codes: { [code]: { count: 1, shards: [[0,0]] } } });
  set("rows/000000", { rows: [{ n: 4, c: [[code, "LOCAL"]], v: ["0"] }] });
  const r = await (await query({ file: id, code: "Example local service" })).json();
  assert.equal(r.matches, 1);
  assert.equal(r.rows[0].c[0][0], code);
  assert.doesNotMatch(JSON.stringify(r), /Example local service/);
});

test("a price file without drug lines does not link to an empty drug-ratio page", async (t) => {
  const {db,view}=fixture();t.after(()=>db.close());
  const content=(await view({file:id})).content;
  assert.match(content,/<h1>/);assert.doesNotMatch(content,/Drug ratios for this file/);
});

test("a damaged row file fails the whole request", async t => {
  const { db, query, view, objects } = fixture();
  t.after(() => db.close());
  const key = "hospital-prices/v1/files/" + sha + "/rows/000000.json.gz", good = objects.get(key)!;
  const text = JSON.stringify({ rows: [{ n: 4, c: [["0450", "RC"]], v: ["0450"] }] });
  const damaged = [good.slice(0, good.length - 9), good.slice(4), new Uint8Array(), gzipSync(text.slice(0, -1)),
    gzipSync(text.slice(0, -2)), gzipSync(text.replace("[[", "[")), gzipSync("{}"), gzipSync("")];
  for (const [i, bytes] of damaged.entries()) {
    objects.set(key, bytes);
    for (const params of [{ code: "0450" }, { browse: "rows" }, { browse: "rows", record: "4" }]) {
      const answer = await query({ file: id, ...params });
      assert.equal(answer.status, 503, i + JSON.stringify(params));
      assert.deepEqual(await answer.json(), { error: "Hospital price data are temporarily unavailable.", message: "Hospital price data are temporarily unavailable." });
      assert.equal((await view({ file: id, ...params })).status, 503);
    }
  }
  objects.set(key, good);
  assert.equal((await query({ file: id, code: "0450" })).status, 200);
});

test("authenticated columns preserve pages, exact values, holds, and the native rollback", async t => {
  const { db, d1, query, objects } = fixture();
  t.after(() => db.close());

  const prefix = "hospital-prices/v1/files/" + sha;
  const tag = "hospital-price-columns-" + "c".repeat(24);
  const packed = [], entries = [];
  let offset = 0;
  const checksum = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  for (let shard = 0; shard < 3; shard++) {
    const key = prefix + "/rows/" + String(shard).padStart(6, "0") + ".json.gz";
    const { rows } = JSON.parse(gunzipSync(objects.get(key)!).toString()) as { rows: Item[] };
    const values = rows.map(row => row.v as string[]);
    const payload = values[0]!.map((_, col) => [3, values.map(row => row[col])]);
    const plain = Buffer.from(JSON.stringify([rows[0]!.n, [], rows.map(row => row.c),
      [3, rows.map((_, index) => index)], true, payload, rows.length]));
    const zipped = zstdCompressSync(plain);
    packed.push(zipped);
    entries.push([offset, zipped.length, checksum(zipped), plain.length, rows.length]);
    offset += zipped.length;
  }
  const validIndex = Buffer.from(JSON.stringify(entries)), combined = Buffer.concat(packed);
  const pin = { id, source: "fields", rowCount: 4, shardCount: 3, indexSha256: checksum(validIndex) };
  const revision = { version: 1, tag, codec: "rank-columns-zstd-v1", r2Only: true,
    sources: [fieldsRelease.tag, factsRelease.tag], files: { [sha]: pin } };
  const getColumn = createHospitalPriceColumnReader(revision);
  const reads: string[] = [], primary: string[] = [];
  let failureMode: "missing" | "bad-index" | "short" | "wrong" | undefined;
  const bucket = { async get(key: string, options?: { range: { offset: number; length: number } }) {
    reads.push(key);
    assert.ok(key.startsWith(tag + "/files/" + sha + "/"));
    if (failureMode === "missing") return null;
    if (key.endsWith("/index.json")) {
      assert.equal(options, undefined);
      const bytes = failureMode === "bad-index" ? Buffer.from("[]") : validIndex;
      return { body: new Response(new Uint8Array(bytes)).body! };
    }
    assert.ok(key.endsWith("/rows.pack") && options);
    const { offset, length } = options.range;
    let bytes = combined.subarray(offset, offset + length);
    if (failureMode === "short") bytes = bytes.subarray(1);
    if (failureMode === "wrong") bytes = new Uint8Array(bytes.length);
    return { body: new Response(new Uint8Array(bytes)).body! };
  } };
  const native = async (key: string) => {
    primary.push(key);
    return objects.get(key) ?? null;
  };
  const columnQuery = (p: Record<string, string>, reader = getColumn) =>
    hospitalPricesApi(d1, new URLSearchParams({ file: id, ...p }), native, reader);

  d1.prices = { columnRelease: tag, bucket };
  for (const params of [
    { browse: "rows", size: "2" }, { browse: "rows", shard: "2", offset: "1" },
    { code: "0450", size: "1" }, { uncoded: "1" }, { code: "0450", shard: "0", record: "6" },
  ]) {
    const expected = await (await query({ file: id, ...params })).json();
    primary.length = 0;
    const response = await columnQuery(params);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), expected);
    const plain = !!params.browse;
    assert.equal(primary.some(key => key.includes("/rows/")), plain);
    if (plain) assert.equal(reads.length, 0);
  }
  assert.equal(reads.filter(key => key.endsWith("/index.json")).length, 1);

  // The compiled lookup must reconstruct the exact verified range table.
  const table = Buffer.alloc(40 * entries.length);
  for (const [i, [, length, hash, size, rows]] of entries.entries()) {
    table.writeUIntLE(Number(length), i * 40, 3);
    table.writeUIntLE(Number(size), i * 40 + 3, 3);
    table.writeUInt16LE(Number(rows), i * 40 + 6);
    table.write(String(hash), i * 40 + 8, 32, "hex");
  }
  const bundled = () => createHospitalPriceColumnReader(revision, { [pin.indexSha256]: table.toString("base64") });
  for (const valid of [true, false]) {
    if (!valid) table[8] ^= 1;
    reads.length = 0;
    primary.length = 0;
    const answer = await columnQuery({ uncoded: "1" }, bundled());
    assert.deepEqual(await answer.json(), await (await query({ file: id, uncoded: "1" })).json());
    assert.equal(reads.length, valid ? 1 : 0);
    assert.equal(primary.some(key => key.includes("/rows/")), !valid);
  }

  // The established grouped fast path retains priority over native/column shards.
  const code = "0450", codeBucket = hash(code).slice(0, 2);
  const rowsAt = (shard: string) =>
    JSON.parse(gunzipSync(objects.get(prefix + "/rows/" + shard + ".json.gz")!).toString()).rows;
  const group = prefix + "/groups/" + codeBucket;
  objects.set(group + ".json.gz", gzipSync(JSON.stringify({ [code]: 0 })));
  objects.set(group + "/000000.json.gz", gzipSync(JSON.stringify({
    [code]: [[0, rowsAt("000000")[0]], [2, rowsAt("000002")[0]]],
  })));
  reads.length = 0;
  primary.length = 0;
  const grouped = await columnQuery({ code, size: "50" });
  assert.deepEqual((await grouped.json()).rows.map((row: Item) => row.n), [4, 6]);
  assert.equal(reads.length, 0);
  assert.ok(primary.some(key => key.startsWith(group)));
  assert.ok(primary.every(key => !key.includes("/rows/")));

  const expected = await (await query({ file: id, uncoded: "1" })).json();
  for (const problem of ["missing", "bad-index", "short", "wrong"] as const) {
    failureMode = problem;
    primary.length = 0;
    reads.length = 0;
    const answer = await columnQuery({ uncoded: "1" }, createHospitalPriceColumnReader(revision));
    assert.equal(answer.status, 200);
    assert.deepEqual(await answer.json(), expected);
    assert.ok(primary.some(key => key.includes("/rows/")));
    assert.equal(reads.length, problem === "missing" || problem === "bad-index" ? 1 : 2);
  }
  failureMode = undefined;

  const badEntries = entries.map(entry => entry.slice());
  badEntries[1]![0] = 0;
  const unsafeIndex = Buffer.from(JSON.stringify(badEntries));
  const unsafeReader = createHospitalPriceColumnReader({ ...revision, files: {
    [sha]: { ...pin, indexSha256: checksum(unsafeIndex) },
  } });
  d1.prices = { columnRelease: tag, bucket: { async get(key) {
    reads.push(key);
    return { body: new Response(new Uint8Array(unsafeIndex)).body! };
  } } };
  reads.length = 0;
  assert.deepEqual(await (await columnQuery({ uncoded: "1" }, unsafeReader)).json(), expected);
  assert.equal(reads.length, 1);
  assert.ok(reads[0]!.endsWith("/index.json"));

  // Rollback, source mismatch, stale identity, and holds are evaluated before optional reads.
  const rollback = [undefined, "stale"];
  for (const columnRelease of rollback) {
    reads.length = 0;
    d1.prices = { columnRelease, bucket };
    assert.deepEqual(await (await columnQuery({ uncoded: "1" })).json(), expected);
    assert.equal(reads.length, 0);
  }
  for (const invalid of [
    { ...revision, sources: revision.sources.slice().reverse() },
    { ...revision, files: { [sha]: { ...pin, id: "stale-id" } } },
    { ...revision, files: { [sha]: { ...pin, rowCount: 99 } } },
    { ...revision, files: { [sha]: { ...pin, source: "facts" } } },
  ]) {
    reads.length = 0;
    d1.prices = { columnRelease: tag, bucket };
    assert.deepEqual(await (await columnQuery({ uncoded: "1" }, createHospitalPriceColumnReader(invalid))).json(), expected);
    assert.equal(reads.length, 0);
  }
  reads.length = 0;
  primary.length = 0;
  assert.equal((await columnQuery({ uncoded: "1", sha256: "b".repeat(64) })).status, 409);
  db.exec("UPDATE commons_sources SET active=0");
  assert.equal((await columnQuery({ uncoded: "1" })).status, 404);
  assert.deepEqual(primary, []);
  assert.deepEqual(reads, []);
});

test("a warm directory cannot reopen a suppressed or unavailable filing while its source remains active", async t => {
  const { db, d1, query, view, calls } = fixture();
  t.after(() => db.close());
  db.exec(readFileSync("migrations-data/0015_code_price_links.sql", "utf8"));
  db.prepare("INSERT INTO code_price_link_builds VALUES(1,?,'2026-12-21',1,1,1,1)").run(sha);
  db.prepare("INSERT INTO code_price_link_release VALUES(1,1,?,'2026-12-21')").run(sha);
  db.prepare("INSERT INTO code_price_files VALUES(1,?,?,'hospital','r')").run(id, sha);
  db.exec(readFileSync("migrations-data/0017_filing_index.sql", "utf8"));
  const cache = new Map<string, Response>();
  let hits = 0;
  d1.projections = { build: "hold-test", store: {
    async match(request) {
      const found = cache.get(request.url);
      if (found) hits++;
      return found?.clone();
    },
    async put(request, response) { cache.set(request.url, response.clone()); },
  } };
  await query({});
  assert.equal((await (await query({})).json()).files[0].full_price_status, "indexed");
  assert.equal(hits, 1);
  assert.equal((await query({ file: id, code: "0450" })).status, 200);
  d1.prices = { columnRelease: "enabled", groupRelease: "enabled", bucket: { async get() {
    return assert.fail("the held filing touched private storage");
  } } };
  for (const status of ["suppressed", "unavailable"]) {
    // Source activity, source revision, and the previously indexed fields stay as before.
    db.prepare("UPDATE commons_records SET status=? WHERE id='r'").run(status);
    calls.length = 0;
    for (const option of [{ browse: "codes" }, { browse: "rows" }, { code: "0450" },
      { uncoded: "1" }, { shard: "0", record: "4" }]) {
      const params = new URLSearchParams({ file: id, sha256: sha, ...option });
      const response = await hospitalPricesApi(d1, params,
        async () => assert.fail("the held filing touched gzip storage"),
        async () => assert.fail("the held filing touched column storage"));
      assert.equal(response.status, 404);
      assert.equal((await view({ file: id, ...option })).status, 404);
    }
    const card = await (await query({ file: id })).json();
    assert.equal(card.summary, undefined);
    assert.equal(card.file.full_price_status, "unavailable");
    assert.equal(card.file.original_status, status);
    assert.equal(card.file.mrf_url, null);
    assert.equal((await (await query({ access: "indexed" })).json()).files.length, 0);
    assert.equal((await (await query({})).json()).files[0].full_price_status, "unavailable");
    assert.deepEqual(calls, []);
  }
  db.exec("UPDATE commons_records SET status='reported' WHERE id='r'");
  assert.equal((await (await query({})).json()).files[0].full_price_status, "indexed");
});

function addReporter(db: DatabaseSync) {
  for (const migration of ["0010_commons_unified", "0015_code_price_links"])
    db.exec(readFileSync("migrations-data/" + migration + ".sql", "utf8"));
  db.exec("INSERT INTO commons_unified_release VALUES (1,1,'directory-1','2026-12-21','{}')");
  const hospital = { id: "facility:393303", ccn: "393303", status: "open", name: "Children's Hospital of Philadelphia",
    short_name: "CHOP", price_files: [{ id }] };
  const file = { id, ccn: hospital.ccn, source_id: "hospital", hospital: { id: hospital.id, ccn: hospital.ccn, in_region: true } };
  const add = db.prepare("INSERT INTO commons_entities VALUES (1,?,?,?)");
  add.run("hospital", hospital.id, JSON.stringify(hospital));
  add.run("price-file", id, JSON.stringify(file));
  db.prepare("INSERT INTO code_price_link_builds VALUES(1,?,'2026-12-21',1,1,1,1)").run(sha);
  db.prepare("INSERT INTO code_price_link_release VALUES(1,1,?,'2026-12-21')").run(sha);
  db.prepare("INSERT INTO code_price_files VALUES(1,?,?,'hospital','r')").run(id, sha);
  return { hospital, file };
}

test("price names use a current reporting link alongside literal word matches and filters", async t => {
  const { db, d1, query, view, calls } = fixture();
  t.after(() => db.close());
  const { hospital } = addReporter(db);
  db.exec("UPDATE commons_records SET fields=json_set(fields,'$.locations[0].location','Children''s Hospital of Philadelphia')");
  const opts = { q: "CHOP", include_linked: "1" };
  const files = async (p: Record<string, string>) => (await (await query(p)).json()).files;
  assert.deepEqual(await files({ q: "CHOP" }), []);
  const expected = { id: hospital.id, name: hospital.name, basis: "listed_location", location: hospital.name, county_fips: "42101" };
  const candidates = await files(opts);
  assert.equal(candidates.length, 1);
  assert.deepEqual(candidates[0].matched_hospital, expected);
  assert.equal((await files({ ...opts, q: "Where can I find CHOP’s price list?" }))[0].id, id);
  const page = await view({ q: "CHOP" });
  assert.match(page.content, /1 publisher file/);
  assert.match(page.content, /<summary>1 searchable file<\/summary>/);
  assert.match(page.content, /hospital-prices\?q=CHOP&amp;include_linked=1/);
  assert.match(page.content, /Listed location/);
  assert.equal((await files({ ...opts, county: "42101", access: "indexed" })).length, 1);
  for (const p of [{ ...opts, county: "42029" }, { ...opts, access: "publisher" }, { ...opts, access: "drugs" }])
    assert.deepEqual(await files(p), []);
  for (const p of [{ include_linked: "1" }, { ...opts, file: id }, { ...opts, include_linked: "0" }])
    assert.equal((await query(p)).status, 400);
  for (const conflict of ["q=HUP", "include_linked=1", "access=indexed&access=publisher", "county=42101&county=34007"]) {
    const params = new URLSearchParams("q=CHOP&include_linked=1&" + conflict);
    assert.equal((await hospitalPricesApi(d1, params)).status, 400, conflict);
  }
  const row = new URLSearchParams({ file: id, record: "1", shard: "1", code: "0450", sha256: sha, ...opts });
  assert.equal(priceRowAddress(row, true), "");
  assert.equal((await hospitalPricesApi(d1, row)).status, 400);
  for (const request of ["CHOP price list", "Where can I find CHOP’s price list?", "CHOP prices in PA", "CHOP in Pennsylvania prices", "CHOP Philadelphia price list"]) {
    const [hit] = await shortcuts(d1, request, true);
    assert.equal(hit?.href, "/discover/data?view=prices&file=" + id + "&sha256=" + sha);
    assert.match(hit!.source, /Posted charges can differ from your bill/);
  }
  for (const request of ["CHOP prices 2025", "CHOP price list in Ohio", "CHOP hospital price list near me",
    "My bill and CHOP prices", "No CHOP charges", "CHOP prices compared with HUP", "CHOP prices for insulin",
    "CHOP Pennsylvania Hospital prices", "CHOP New Jersey prices", "CHOP in London posted prices",
    "CHOP Pennsylvania prices 2024", "CHOP Philadelphia County payments", "CHOP in Bucks County price list"])
    assert.equal(await namedPriceFiles(d1, request), undefined);
  db.prepare("INSERT INTO commons_records SELECT 'literal',track,source_id,subject_id,subject_type,record_type,period_start,period_end,county_fips,status,?,source_url,?,json_set(fields,'$.locations[0].location','CHOP campus','$.mrf_url',?) FROM commons_records WHERE id='r'")
    .run("file", "second", url + "?other");
  const both = await files(opts);
  assert.equal(both.length, 2);
  assert.equal(both[0].id, id);
  assert.equal(both[1].matched_hospital, undefined);
  assert.deepEqual(await files({ q: "CHOP" }), [both[1]]);
  assert.equal(calls.length, 0);
});

test("a filing can be withdrawn or reassigned independently of its hospital card", async t => {
  const { db, d1, query, calls } = fixture();
  t.after(() => db.close());
  const { hospital, file } = addReporter(db);
  const find = async () => (await (await query({ q: "CHOP", include_linked: "1" })).json()).files;
  assert.equal((await find())[0].matched_hospital.basis, "reporting_number");
  const closed = { ...hospital, id: "facility:399812", ccn: "399812", status: "program" };
  db.prepare("INSERT INTO commons_entities VALUES (1,'hospital',?,?)").run(closed.id, JSON.stringify(closed));
  assert.equal((await find()).length, 1);
  const wrong = { ...file, hospital: { ...file.hospital, ccn: "390111" } };
  db.prepare("UPDATE commons_entities SET body=? WHERE kind='price-file'").run(JSON.stringify(wrong));
  assert.deepEqual(await find(), []);
  db.prepare("UPDATE commons_entities SET body=? WHERE kind='price-file'").run(JSON.stringify(file));
  for (const change of [
    "UPDATE commons_entities SET body=json_set(body,'$.status','open') WHERE id='facility:399812'",
    "UPDATE commons_entities SET body=json_set(body,'$.closed',1) WHERE kind='hospital'",
    "UPDATE commons_entities SET body=json_set(body,'$.source_id','other') WHERE kind='price-file'",
    "UPDATE commons_entities SET body=json_set(body,'$.ccn','390111') WHERE kind='price-file'",
    "UPDATE commons_entities SET body=json_set(body,'$.hospital.id','facility:390111') WHERE kind='price-file'",
    "UPDATE commons_entities SET body=json_set(body,'$.hospital.in_region',0) WHERE kind='price-file'",
    "UPDATE commons_sources SET active=0",
    "UPDATE commons_records SET status='unavailable'",
    "UPDATE commons_records SET fields=json_set(fields,'$.sha256',lower(hex(zeroblob(32))))",
    "UPDATE commons_records SET fields=json_set(fields,'$.mrf_url','https://hospital.example/new-file')",
    "UPDATE commons_records SET fields=json_set(fields,'$.full_price_status','lookup_only')",
    "DELETE FROM code_price_link_release",
  ]) {
    db.exec("SAVEPOINT change");
    db.exec(change);
    assert.deepEqual(await find(), [], change);
    db.exec("ROLLBACK TO change; RELEASE change");
  }
  const prepare = d1.prepare.bind(d1);
  d1.prepare = sql => {
    if (sql.includes("FROM code_price_link_release")) db.exec("UPDATE commons_unified_release SET revision='directory-2'");
    return prepare(sql);
  };
  assert.deepEqual(await find(), []);
  assert.equal(calls.length, 0);
});

test("a missing crosswalk preserves the ordinary search and the JSON link stays literal", async t => {
  const { db, query, view } = fixture();
  t.after(() => db.close());
  db.exec("UPDATE commons_records SET fields=json_set(fields,'$.locations[0].location','CHOP clinic')");
  const result = await view({ q: "CHOP" });
  assert.equal(result.status, 200);
  assert.match(result.content, /Hospital name links are temporarily unavailable/);
  assert.match(result.content, /1 publisher file/);
  assert.doesNotMatch(result.content, /include_linked/);
  assert.equal((await (await query({ q: "CHOP" })).json()).files.length, 1);
  assert.equal((await query({ q: "CHOP", include_linked: "1" })).status, 503);
});

test("a named campus must be present in the current listed locations, even if a sibling sorts first", async t => {
  const { db, d1, query, calls } = fixture();
  t.after(() => db.close());
  addReporter(db);
  const siblingUrl = url + "?related";
  const sibling = hash(siblingUrl).slice(0, 16);
  const reporter = { id: "facility:310086", name: "Jefferson Stratford Hospital", ccn: "310086" };
  const campus = "Jefferson Cherry Hill Hospital";
  const locations = [{ location: campus, county_fips: "34007" }];
  db.exec("DELETE FROM commons_entities");
  const add = db.prepare("INSERT INTO commons_entities VALUES(1,?,?,?)");
  add.run("hospital", reporter.id, JSON.stringify({ ...reporter, status: "open", short_name: "Jefferson Stratford",
    price_files: [{ id: sibling }, { id }] }));
  for (const [key, name] of [[sibling, campus], [id, reporter.name]] as const) {
    add.run("price-file", key, JSON.stringify({ id: key, source_id: "hospital", ccn: reporter.ccn,
      locations: [{ location: name }], hospital: { ...reporter, in_region: true } }));
    db.prepare("INSERT INTO commons_search(name,generation,kind,id) VALUES(?,1,'price-file',?)").run(name, key);
  }
  db.prepare("UPDATE commons_records SET fields=json_set(fields,'$.locations',json(?))")
    .run(JSON.stringify([{ location: reporter.name, county_fips: "34007" }]));
  db.prepare("INSERT INTO commons_records VALUES('s','hospital-prices','hospital','price-file:b','hospital_price_file','hospital-price-file',NULL,NULL,NULL,'reported','sibling',?,'file',?)")
    .run(siblingUrl, JSON.stringify({ locations, mrf_url: siblingUrl, sha256: sha, full_price_status: "indexed" }));
  db.prepare("INSERT INTO code_price_files VALUES(1,?,?,'hospital','s')").run(sibling, sha);
  const lookup = async (q: string) => (await (await query({ q, include_linked: "1" })).json()).files;
  const results = await lookup("Jefferson Stratford price list");
  assert.deepEqual(results.map((f: any) => [f.id, f.matched_hospital.basis]), [[id, "listed_location"], [sibling, "reporting_number"]]);
  const hits = await shortcuts(d1, "Jefferson Stratford price list", true);
  assert.equal(hits.length, 2);
  assert.match(hits[0]!.title, /Stratford/);
  assert.match(hits[1]!.title, /Cherry Hill/);
  assert.match(hits[1]!.source, /reporting number/);
  assert.equal(hits.filter(h => h.source.includes("differ from your bill")).length, 1);
  const direct = await lookup("Jefferson Cherry Hill charges");
  assert.equal(direct.length, 1);
  assert.equal(direct[0].id, sibling);
  assert.deepEqual(direct[0].matched_hospital, { id: reporter.id, name: reporter.name, basis: "listed_location", ...locations[0] });
  assert.equal(results[1].matched_hospital.location, null);
  assert.equal(results[1].matched_hospital.county_fips, null);
  for (const term of ["Jefferson Cherry Hill prices in New Jersey", "Jefferson Cherry Hill NJ price list", "Jefferson Cherry Hill prices in NJ", "Jefferson Cherry Hill NJ", "Jefferson Cherry Hill"])
    assert.deepEqual(await lookup(term), direct, term);

  // The index splits "Women & Families" into two words. The reader's "and" is not one of them.
  const women = "Jefferson Women & Families Hospital";
  db.exec("SAVEPOINT women");
  db.prepare("UPDATE commons_entities SET body=json_set(body,'$.locations[0].location',?) WHERE id=?").run(women, sibling);
  db.prepare("UPDATE commons_search SET name=? WHERE id=?").run(women, sibling);
  db.prepare("UPDATE commons_records SET fields=json_set(fields,'$.locations[0].location',?) WHERE id='s'").run(women);
  for (const q of ["Jefferson Women & Families Hospital prices", "Jefferson Women and Families Hospital prices"])
    assert.deepEqual((await lookup(q)).map((f: any) => f.id), [sibling], q);
  db.exec("ROLLBACK TO women; RELEASE women");

  // The publisher's capitals do not make its own hospital look like another one.
  db.exec("SAVEPOINT capitals");
  db.exec("UPDATE commons_entities SET body=json_set(body,'$.name','JEFFERSON STRATFORD HOSPITAL') WHERE kind='hospital'");
  const capitals = await shortcuts(d1, "Jefferson Stratford price list", true);
  assert.doesNotMatch(capitals.find(h => /Stratford/.test(h.title))!.source, /reporting number/);
  db.exec("ROLLBACK TO capitals; RELEASE capitals");

  // Another site in the same file is outside New Jersey.
  db.prepare("UPDATE commons_records SET fields=json_set(fields,'$.locations[1]',json(?)) WHERE id='s'")
    .run(JSON.stringify({ location: "Philadelphia Site", county_fips: "42101" }));
  assert.deepEqual(await lookup("Jefferson Cherry Hill prices in PA"), []);
  assert.deepEqual(await lookup("Jefferson Cherry Hill prices Philadelphia"), []);
  assert.equal(await namedPriceFiles(d1, "Jefferson Cherry Hill prices", false, "42101"), undefined);
  const [hit] = await shortcuts(d1, "Jefferson Cherry Hill prices NJ", true);
  assert.match(hit!.title, /Cherry Hill/);
  assert.match(hit!.source, /2 listed locations/);
  const original = d1.prepare.bind(d1);
  d1.prepare = sql => {
    if (sql.includes("json_each(?) k")) db.exec("UPDATE commons_unified_release SET revision='directory-2'");
    return original(sql);
  };
  assert.deepEqual(await lookup("Jefferson Cherry Hill charges"), []);
  d1.prepare = original;
  assert.equal((await lookup("Jefferson Cherry Hill charges")).length, 1);
  assert.equal((await lookup("Jefferson Cherry Hill charges in Camden County")).length, 1);
  assert.equal((await lookup("Jefferson Cherry Hill charges in Gloucester County")).length, 0);
  db.exec("UPDATE commons_records SET fields=json_set(fields,'$.locations[0].location','Another Hospital') WHERE id='s'");
  assert.deepEqual(await lookup("Jefferson Cherry Hill charges"), []);
  assert.equal(calls.length, 0);
});

test("a town must belong to the requested site on both the current profile and the price file", async t => {
  const { db, d1, calls } = fixture();
  t.after(() => db.close());
  const { hospital } = addReporter(db);
  const location = { location: hospital.name, county_fips: "42101" };
  const city = { name: hospital.name, city: "Sample Town", county_fips: "42101", kind: "campus" };
  const sibling = { name: "Sibling Hospital", city: "Other Town", county_fips: "42101", kind: "campus" };
  const replace = (a: typeof city) => db.prepare("UPDATE commons_entities SET body=? WHERE kind='hospital'")
    .run(JSON.stringify({ ...hospital, covers: { campuses: [a, sibling] } }));
  replace(city);
  db.prepare("UPDATE commons_records SET fields=json_set(fields,'$.locations',json(?))")
    .run(JSON.stringify([location, { location: sibling.name, county_fips: sibling.county_fips }]));
  const lookup = (q = "CHOP in Sample Town, PA price file") => namedPriceFiles(d1, q);
  assert.equal((await lookup())?.files[0]?.matched_hospital?.location, hospital.name);
  assert.equal((await lookup("CHOP Sample Town prices"))?.files.length, 1);
  assert.equal((await namedPriceFiles(d1, "CHOP Sample Town PA", true))?.files.length, 1);
  assert.equal(await lookup("CHOP Sample Town PA"), undefined);
  assert.equal((await lookup("CHOP price list in Philadelphia County"))?.files.length, 1);
  for (const term of ["Other Town", "Sample Town NJ", "Another Town", "Sample Town 2024", "Sample Town or Other Town"])
    assert.equal(await lookup("CHOP in " + term + " posted charges"), undefined, term);
  for (const bad of [{ ...city, county_fips: "42091" }, { ...city, name: sibling.name }, { ...city, city: sibling.city }, { ...city, kind: "outpatient" }]) {
    replace(bad);
    assert.equal(await lookup(), undefined);
  }
  replace(city);
  db.exec("UPDATE commons_records SET fields=json_set(fields,'$.locations[0].location','New Town Hospital')");
  assert.equal(await lookup(), undefined);
  assert.deepEqual(calls, []);
});

test("the file page uses a readable heading and preserves the reported name", async t => {
  const { db, query, view } = fixture();
  t.after(() => db.close());
  const filed = "Sample Hospital, The";
  db.prepare("UPDATE commons_records SET fields=json_set(fields,'$.hospital_name_as_reported',?)").run(filed);
  const html = (await view({ file: id })).content;
  assert.match(html, /<h1>The Sample Hospital<\/h1>/);
  assert.match(html, /Filed as Sample Hospital, The/);
  assert.equal((await (await query({ file: id })).json()).file.name, filed);
  db.exec("UPDATE commons_records SET status='unavailable'");
  const held = (await view({ file: id })).content;
  assert.match(held, /<h2>File unavailable<\/h2>/);
  assert.doesNotMatch(held, /Original price file|Hospital price lookup/);
});
