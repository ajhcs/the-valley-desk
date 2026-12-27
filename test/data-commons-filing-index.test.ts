import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { serveFilingIndex } from "../src/data/commons-filing-index.ts";

const path = "/api/data/v1/filing-index";
const origin = "https://example.test";
const sha256 = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const bytes = gzipSync("synthetic filing index");
const version = { generation: 1, revision: "1".repeat(64), sha256: sha256(bytes), files: 2, codes: 1, links: 2, bytes: bytes.length };
const migrateStamp = readFileSync("migrations-data/0017_filing_index.sql", "utf8");
const restamp = "INSERT INTO filing_index_stamp VALUES(1,lower(hex(randomblob(32)))) ON CONFLICT(id) DO UPDATE SET nonce=excluded.nonce";
const glossary = { generation: 1, revision: "e".repeat(64), systems: ["CPT"] };
const file = (source: string) => {
  const url = `https://example.test/${source}.csv`;
  const id = sha256(url).slice(0, 16);
  return { id, source, url, sha256: sha256(source), publisher: "Synthetic Hospital", location: source + " campus" };
};
const filings = [file("one"), file("two")].sort((a, b) => a.id.localeCompare(b.id));
const manifest = { version, glossary, filingMetadataSha256: sha256(JSON.stringify(filings.map(f => [f.id, f.sha256, f.publisher, [f.location]]))) };

function fixture(t: test.TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const name of ["0003_reviewed_records", "0009_code_meanings", "0015_code_price_links", "0016_seal_code_price_links"]) {
    db.exec(readFileSync(`migrations-data/${name}.sql`, "utf8"));
  }
  db.prepare("INSERT INTO code_price_link_builds VALUES(1,?,'2026-12-21',2,1,2,0)").run(version.revision);
  for (const f of filings) {
    db.prepare("INSERT INTO commons_sources VALUES('hospital-prices',?,?,?,? ,?,NULL,'2026-12-21','1',1,1)")
      .run(f.source, f.publisher, f.publisher, f.url, f.url);
    db.prepare(`INSERT INTO commons_records VALUES(?,'hospital-prices',?,'test','hospital','hospital-price-file',
      NULL,NULL,NULL,'reported','test',?,'test',?)`).run(f.source, f.source, f.url, JSON.stringify({
        mrf_url: f.url, full_price_status: "indexed", sha256: f.sha256, locations: [{ location: f.location }],
      }));
    db.prepare("INSERT INTO code_price_files VALUES(1,?,?,?,?)").run(f.id, f.sha256, f.source, f.source);
  }
  db.prepare("INSERT INTO code_price_postings VALUES(1,'CPT:00000',?)").run(JSON.stringify(filings.map(f => [f.id, "00000"])));
  db.exec("UPDATE code_price_link_builds SET sealed=1 WHERE generation=1");
  db.prepare("INSERT INTO code_price_link_release VALUES(1,1,?,'2026-12-21')").run(version.revision);
  db.prepare("INSERT INTO code_meaning_release VALUES(1,1,?,'2026-12-21',?)")
    .run(glossary.revision, JSON.stringify({ systems: glossary.systems }));
  db.exec("INSERT INTO code_meanings VALUES(1,'CPT','00000','{}')");
  const reads = { sql: 0, bucket: 0 };
  const sqlReads: { stamp: boolean; rows: number }[] = [];
  let onRead: (stage: "before" | "after", stamp: boolean) => void = () => {};
  let object: Uint8Array | null = bytes;
  const env = {
    VALLEY_FILING_INDEX_RELEASE: version.revision,
    DIRECTORY_PUBLIC_ENABLED: "true",
    VALLEY_DATA_DB: {
      prepare(sql: string) {
        const all = async <T>(...params: never[]) => {
          reads.sql++;
          const stamp = sql.includes("filing_index_stamp");
          onRead("before", stamp);
          const results = db.prepare(sql).all(...params) as T[];
          sqlReads.push({ stamp, rows: results.length });
          onRead("after", stamp);
          return { results };
        };
        return { all, bind: (...params: never[]) => ({ all: <T>() => all<T>(...params) }) };
      },
    },
    VALLEY_PRICE_BUCKET: {
      async get(key: string) {
        reads.bucket++;
        assert.equal(key, "filing-index/v1/" + version.sha256 + ".bin.gz");
        return object ? { body: new Response(Uint8Array.from(object)).body! } : null;
      },
    },
  };
  const request = (suffix = "", init?: RequestInit, host = origin) => new Request(host + path + suffix, init);
  const get = (suffix = "") => serveFilingIndex(request(suffix), env, manifest);
  const enableStamp = () => {
    db.exec(migrateStamp);
    const stamped = { ...env, CF_VERSION_METADATA: { id: "test-build" } };
    return { stamped, check: () => serveFilingIndex(request("?check=1"), stamped, manifest) };
  };
  return { db, env, reads, sqlReads, request, get, enableStamp,
    setObject(value: Uint8Array | null) { object = value; },
    onRead(callback: typeof onRead) { onRead = callback; } };
}

function noStore(response: Response) {
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("cdn-cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), null);
}

async function unavailable(response: Response) {
  assert.equal(response.status, 503);
  noStore(response);
  assert.equal(response.headers.get("x-index-sha256"), null);
  assert.deepEqual(await response.json(), { error: "filing_index_unavailable" });
}

test("filing index requires the exact release and a same-origin browser request", async t => {
  const { env, request, reads } = fixture(t);
  for (const rejected of [{ ...env, VALLEY_FILING_INDEX_RELEASE: undefined },
    { ...env, VALLEY_FILING_INDEX_RELEASE: "wrong" }, { ...env, DIRECTORY_PUBLIC_ENABLED: "false" }]) {
    const response = await serveFilingIndex(request(), rejected, manifest);
    assert.equal(response.status, 404);
    noStore(response);
  }
  for (const headers of [{ "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "https://other.test" }]) {
    const response = await serveFilingIndex(request("", { headers }), env, manifest);
    assert.equal(response.status, 404);
    noStore(response);
  }
  const head = await serveFilingIndex(request("", { method: "HEAD" }), env, manifest);
  assert.equal(head.status, 405);
  assert.equal(head.headers.get("allow"), "GET");
  assert.equal((await serveFilingIndex(request("?check=1&check=1"), env, manifest)).status, 400);
  assert.deepEqual(reads, { sql: 0, bucket: 0 });
  authority(await serveFilingIndex(request("?check=1", { headers: {
    origin, "sec-fetch-site": "same-origin", "user-agent": "any human or machine client",
  } }), env, manifest), "full");
});

test("filing index sends pinned gzip bytes and performs a light, current check", async t => {
  const { get, reads } = fixture(t);
  const check = await get("?check=1");
  assert.equal(check.status, 200);
  noStore(check);
  assert.deepEqual(await check.json(), version);
  assert.deepEqual(reads, { sql: 2, bucket: 0 });
  const binary = await get();
  assert.equal(binary.status, 200);
  noStore(binary);
  assert.equal(binary.headers.get("content-type"), "application/octet-stream");
  assert.equal(binary.headers.get("content-encoding"), null);
  assert.equal(binary.headers.get("x-index-sha256"), version.sha256);
  assert.equal(binary.headers.get("x-index-revision"), version.revision);
  assert.deepEqual(Buffer.from(await binary.arrayBuffer()), bytes);
  assert.deepEqual(reads, { sql: 4, bucket: 1 });
});

const failures = {
  "source withdrawn": "UPDATE commons_sources SET active=0 WHERE source_id='one'",
  "record suppressed": "UPDATE commons_records SET status='suppressed' WHERE id='one'",
  "record reassigned": "UPDATE commons_records SET source_id='two' WHERE id='one'",
  "wrong record type": "UPDATE commons_records SET record_type='other' WHERE id='one'",
  "index withdrawn": "UPDATE commons_records SET fields=json_set(fields,'$.full_price_status','pending') WHERE id='one'",
  "source hash changed": "UPDATE commons_records SET fields=json_set(fields,'$.sha256','different') WHERE id='one'",
  "file ID changed": "UPDATE commons_records SET fields=json_set(fields,'$.mrf_url','https://example.test/updated.csv') WHERE id='one'",
  "location changed": "UPDATE commons_records SET fields=json_set(fields,'$.locations[0].location','Another campus') WHERE id='one'",
  "publisher changed": "UPDATE commons_sources SET publisher='Another publisher' WHERE source_id='one'",
  "release revision changed": "UPDATE code_price_link_release SET revision=printf('%064d',2)",
  "glossary revision changed": "UPDATE code_meaning_release SET revision=printf('%064d',2)",
  "glossary system withdrawn": "UPDATE code_meaning_release SET about=json_set(about,'$.systems',json('[]'))",
  "release rotated": "INSERT INTO code_price_link_builds SELECT 2,revision,loaded,file_count,code_count,posting_count,1 FROM code_price_link_builds WHERE generation=1; UPDATE code_price_link_release SET generation=2",
  "release unsealed": `DELETE FROM code_price_link_release; UPDATE code_price_link_builds SET sealed=0; INSERT INTO code_price_link_release VALUES(1,1,'${version.revision}','2026-12-21')`,
  "authority unavailable": "DROP TABLE code_price_link_release",
};
for (const [name, change] of Object.entries(failures)) {
  test(`filing index stops serving the whole index when ${name}`, async t => {
    const { db, get } = fixture(t);
    assert.equal((await get("?check=1")).status, 200);
    db.exec(change);
    await unavailable(await get("?check=1"));
    await unavailable(await get());
  });
}

test("filing index rejects missing, truncated and wrong-digest objects", async t => {
  const { get, setObject, reads } = fixture(t);
  const corrupt = Uint8Array.from(bytes);
  corrupt[5] ^= 1;
  for (const object of [null, bytes.subarray(1), corrupt, Buffer.concat([bytes, bytes])]) {
    setObject(object);
    await unavailable(await get());
  }
  assert.deepEqual(reads, { sql: 0, bucket: 4 });
});

test("filing index checks for withdrawal after fetching the object", async t => {
  const { request, db, env } = fixture(t);
  env.VALLEY_PRICE_BUCKET.get = async () => {
    db.exec("UPDATE commons_sources SET active=0 WHERE source_id='one'");
    return { body: new Response(Uint8Array.from(bytes)).body! };
  };
  await unavailable(await serveFilingIndex(request(), env, manifest));
});

function authority(response: Response, mode: string) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-index-authority"), mode);
  noStore(response);
}

test("a stamped check uses one returned SQL row and no bucket reads only after a full approval", async t => {
  const { enableStamp, sqlReads, reads, request } = fixture(t);
  const { stamped, check } = enableStamp();
  authority(await check(), "full");
  assert.deepEqual(sqlReads.splice(0), [{ stamp: true, rows: 1 }, { stamp: false, rows: 2 }]);
  authority(await check(), "stamp");
  assert.deepEqual(sqlReads.splice(0), [{ stamp: true, rows: 1 }]);
  assert.equal(reads.bucket, 0);
  authority(await serveFilingIndex(request(), stamped, manifest), "full");
  assert.deepEqual(sqlReads.splice(0), [{ stamp: true, rows: 1 }, { stamp: false, rows: 2 }]);
  assert.equal(reads.bucket, 1);
});

test("stamp approval is bound to the database binding, app build and exact manifest", async t => {
  const a = fixture(t);
  const b = fixture(t);
  const { stamped, check } = a.enableStamp();
  const other = b.enableStamp();
  // Even copying a database nonce does not share this isolate's approval.
  const { nonce } = a.db.prepare("SELECT nonce FROM filing_index_stamp").get()!;
  b.db.prepare("UPDATE filing_index_stamp SET nonce=?").run(nonce!);
  authority(await check(), "full");
  authority(await check(), "stamp");
  authority(await other.check(), "full");
  authority(await other.check(), "stamp");
  stamped.CF_VERSION_METADATA.id = "new-build";
  authority(await check(), "full");
  authority(await check(), "stamp");
  const changedManifest = { ...manifest, version: { ...version, links: 3 } };
  await unavailable(await serveFilingIndex(a.request("?check=1"), stamped, changedManifest));
});

test("per-request database wrappers measure all SQL and share approval only through the raw binding", async t => {
  const { request, enableStamp } = fixture(t);
  const { stamped } = enableStamp();
  const binding = stamped.VALLEY_DATA_DB;
  let preparations = 0;
  const env = { ...stamped, VALLEY_DATA_DB: { prepare() { throw new Error("raw binding is identity only"); } } };
  const check = () => serveFilingIndex(request("?check=1"), env, manifest, {
    prepare(sql) {
      preparations++;
      return binding.prepare(sql);
    },
  });
  authority(await check(), "full");
  assert.equal(preparations, 2);
  authority(await check(), "stamp");
  assert.equal(preparations, 3);
});

test("withdrawal and restamping cannot inherit a prior approval", async t => {
  const { db, enableStamp, sqlReads } = fixture(t);
  const { check } = enableStamp();
  authority(await check(), "full");
  authority(await check(), "stamp");
  sqlReads.splice(0);
  db.exec("UPDATE commons_sources SET active=0 WHERE source_id='one'");
  await unavailable(await check());
  assert.deepEqual(sqlReads.splice(0), [{ stamp: true, rows: 0 }, { stamp: false, rows: 1 }]);
  db.exec(restamp);
  await unavailable(await check());
  assert.deepEqual(sqlReads.splice(0), [{ stamp: true, rows: 1 }, { stamp: false, rows: 1 }]);
  db.exec("UPDATE commons_sources SET active=1 WHERE source_id='one'");
  authority(await check(), "full");
  authority(await check(), "full");
  db.exec(restamp);
  authority(await check(), "full");
  authority(await check(), "stamp");
});

test("a replacement stamp published during the full read still requires its own approval", async t => {
  const { db, enableStamp, onRead } = fixture(t);
  const { check } = enableStamp();
  onRead((stage, stamp) => {
    if (!stamp || stage !== "after") return;
    onRead(() => {});
    db.exec("UPDATE commons_sources SET title='new title' WHERE source_id='one'");
    db.exec(restamp);
  });
  authority(await check(), "full");
  authority(await check(), "full");
  authority(await check(), "stamp");
});

test("a withdrawal after the stamp is sampled and before full verification denies approval", async t => {
  const { db, enableStamp, onRead } = fixture(t);
  const { check } = enableStamp();
  onRead((stage, stamp) => {
    if (!stamp || stage !== "after") return;
    onRead(() => {});
    db.exec("UPDATE commons_sources SET active=0 WHERE source_id='one'");
    db.exec(restamp);
  });
  await unavailable(await check());
  await unavailable(await check());
});

test("missing stamp falls back, and failed reads fail closed", async t => {
  const { db, enableStamp, onRead, sqlReads } = fixture(t);
  const { check } = enableStamp();
  authority(await check(), "full");
  authority(await check(), "stamp");
  sqlReads.splice(0);
  onRead((stage, stamp) => {
    if (stage === "before" && stamp) throw new Error("temporary stamp failure");
  });
  await unavailable(await check());
  assert.deepEqual(sqlReads.splice(0), []);
  onRead(() => {});
  authority(await check(), "stamp");
  db.exec("DROP TABLE filing_index_stamp");
  authority(await check(), "full");
  onRead((stage, stamp) => {
    if (stage === "before" && !stamp) throw new Error("authority unavailable");
  });
  await unavailable(await check());
});


test("production mutation triggers track current authority, not staged rows or unrelated tracks", async t => {
  const { db, enableStamp } = fixture(t);
  db.exec(`
    INSERT INTO code_price_link_builds SELECT 2,revision,loaded,file_count,code_count,posting_count,0 FROM code_price_link_builds;
    INSERT INTO code_price_files SELECT 2,id,sha256,source_id,record_id FROM code_price_files;
    INSERT INTO code_price_postings SELECT 2,key,postings FROM code_price_postings;
    INSERT INTO commons_sources SELECT 'other-track',source_id,publisher,title,url,reuse_evidence_url,attribution,loaded,revision,row_count,active
      FROM commons_sources WHERE source_id='one';
  `);
  const { check } = enableStamp();
  const nonce = () => db.prepare("SELECT nonce FROM filing_index_stamp WHERE id=1").get()?.nonce;
  const start = nonce();
  authority(await check(), "full");
  db.exec("UPDATE commons_sources SET title='unrelated' WHERE track='other-track'");
  db.exec("INSERT OR REPLACE INTO code_price_postings VALUES(2,'CPT:00001','[]')");
  db.exec("DELETE FROM code_price_files WHERE generation=2");
  db.exec("UPDATE code_price_link_builds SET loaded='2026-12-22' WHERE generation=2");
  db.exec("INSERT INTO code_meanings VALUES(2,'CPT','00001','{}')");
  assert.equal(nonce(), start);
  authority(await check(), "stamp");

  db.exec("INSERT OR REPLACE INTO code_price_link_release SELECT * FROM code_price_link_release");
  assert.notEqual(nonce(), start);
  authority(await check(), "full");
  authority(await check(), "stamp");
  assert.throws(() => db.exec("INSERT OR REPLACE INTO code_price_link_builds SELECT * FROM code_price_link_builds WHERE generation=1"), /active code price link build is immutable/);
  assert.throws(() => db.exec("UPDATE OR REPLACE code_price_link_builds SET generation=1 WHERE generation=2"), /active code price link build is immutable/);
  assert.throws(() => db.exec("DELETE FROM code_price_link_builds WHERE generation=1"), /active code price link build is immutable/);
  authority(await check(), "stamp");
  db.exec("DELETE FROM code_price_link_release");
  assert.equal(nonce(), undefined);
  await unavailable(await check());
});

test("REPLACE by an unrelated track evicts a hospital record and invalidates the stamp", async t => {
  const { db, enableStamp } = fixture(t);
  db.exec(`INSERT INTO commons_sources SELECT 'other-track',source_id,publisher,title,url,reuse_evidence_url,attribution,loaded,revision,row_count,active
    FROM commons_sources WHERE source_id='one'`);
  const { check } = enableStamp();
  authority(await check(), "full");
  authority(await check(), "stamp");
  db.exec(`INSERT OR REPLACE INTO commons_records SELECT id,'other-track',source_id,subject_id,subject_type,record_type,
    period_start,period_end,county_fips,status,source_record_id,source_url,source_locator,fields FROM commons_records WHERE id='one'`);
  assert.equal(db.prepare("SELECT nonce FROM filing_index_stamp").get(), undefined);
  await unavailable(await check());
});

test("glossary mutations invalidate eligibility even after a fresh stamp", async t => {
  const { db, enableStamp } = fixture(t);
  const { check } = enableStamp();
  authority(await check(), "full");
  authority(await check(), "stamp");
  db.exec("DELETE FROM code_meanings WHERE generation=1 AND code='00000'");
  await unavailable(await check());
  db.exec(restamp);
  await unavailable(await check());
});

test("a glossary generation edited while inactive cannot regain eligibility on rollback", async t => {
  const { db, enableStamp } = fixture(t);
  const { check } = enableStamp();
  authority(await check(), "full");
  authority(await check(), "stamp");
  db.exec("INSERT INTO code_meanings SELECT 2,system,code,body FROM code_meanings WHERE generation=1");
  db.exec("UPDATE code_meaning_release SET generation=2");
  db.exec("DELETE FROM code_meanings WHERE generation=1");
  db.exec("UPDATE code_meaning_release SET generation=1");
  db.exec(restamp);
  await unavailable(await check());
});

for (const operation of ["insert", "update"]) {
  test(`a code-price pointer ${operation} audits staggered glossary rollback without poisoning another pair`, async t => {
    const { db, enableStamp } = fixture(t);
    const priceRevision = "2".repeat(64);
    const glossaryRevision = "f".repeat(64);
    db.prepare(`INSERT INTO code_price_link_builds
      SELECT 2,?,loaded,file_count,code_count,posting_count,0 FROM code_price_link_builds WHERE generation=1`).run(priceRevision);
    db.exec(`
      INSERT INTO code_price_files SELECT 2,id,sha256,source_id,record_id FROM code_price_files WHERE generation=1;
      INSERT INTO code_price_postings SELECT 2,'CPT:00001',postings FROM code_price_postings WHERE generation=1;
      UPDATE code_price_link_builds SET sealed=1 WHERE generation=2;
      INSERT INTO code_meanings VALUES(2,'CPT','00001','{}');
    `);
    const { check } = enableStamp();
    const pointPrice = (generation: number, revision: string) => {
      if (operation === "insert") {
        db.exec("DELETE FROM code_price_link_release");
        db.prepare("INSERT INTO code_price_link_release VALUES(1,?,?,'2026-12-21')").run(generation, revision);
      } else {
        db.prepare("UPDATE code_price_link_release SET generation=?,revision=? WHERE id=1").run(generation, revision);
      }
    };
    const pointGlossary = (generation: number, revision: string) =>
      db.prepare("UPDATE code_meaning_release SET generation=?,revision=? WHERE id=1").run(generation, revision);

    authority(await check(), "full");
    pointPrice(2, priceRevision);
    assert.equal(db.prepare("SELECT price_generation FROM filing_index_ineligible_pair").get()?.price_generation, 2);
    pointPrice(1, version.revision);
    authority(await check(), "full");
    authority(await check(), "stamp");

    pointPrice(2, priceRevision);
    pointGlossary(2, glossaryRevision);
    db.exec("UPDATE code_meanings SET code='00001' WHERE generation=1");
    pointGlossary(1, glossary.revision);
    assert.equal(db.prepare("SELECT count(*) n FROM filing_index_current_glossary_gap").get()?.n, 0);
    pointPrice(1, version.revision);
    assert.equal(db.prepare("SELECT count(*) n FROM filing_index_dirty_glossary").get()?.n, 0);
    assert.equal(db.prepare("SELECT count(*) n FROM filing_index_ineligible_pair WHERE price_generation=1").get()?.n, 1);
    await unavailable(await check());
  });
}

test("the pre-migration path independently requires all compiled codes in the public glossary", async t => {
  const { db, get, enableStamp } = fixture(t);
  authority(await get("?check=1"), "full");
  db.exec("DELETE FROM code_meanings WHERE generation=1 AND code='00000'");
  await unavailable(await get("?check=1"));
  const { check } = enableStamp();
  await unavailable(await check());
});

// #205 only. Rebuild all 77 real filing identities from public committed records.
// The synthetic posting exercises migration 0017. This fixture never needs R2.
function transitionFixture(t: test.TestContext) {
  const f = fixture(t);
  const { db, env, request } = f;
  const release = JSON.parse(readFileSync("scripts/filing-index/release.json", "utf8")) as typeof manifest;
  const { generation, revision, files, codes, links } = release.version;
  const previous = "0161961829bd6c38b1a80f544054b23bd0c422df0226343840302e716614a64e";
  const folder = "scripts/regional-data/waves/hospital-prices/";
  db.prepare("INSERT INTO code_price_link_builds VALUES(?,?,'2026-12-21',?,?,?,0)").run(generation, revision, files, codes, links);
  for (const s of JSON.parse(readFileSync(folder + "sources.json", "utf8"))) {
    db.prepare("INSERT INTO commons_sources VALUES('hospital-prices',?,?,?,?,?,NULL,'2026-12-21','1',1,1)")
      .run(s.source_id, s.publisher, s.title, s.url, s.reuse_evidence_url);
  }
  for (const line of readFileSync(folder + "records.jsonl", "utf8").trim().split("\n")) {
    const r = JSON.parse(line);
    if (r.record_type !== "hospital-price-file" || r.status !== "reported" || r.fields.full_price_status !== "indexed") continue;
    db.prepare("INSERT INTO commons_records VALUES(?,'hospital-prices',?,'test','hospital',?,NULL,NULL,NULL,?,'test',?,'test',?)")
      .run(r.id, r.source_id, r.record_type, r.status, r.source_url, JSON.stringify(r.fields));
    db.prepare("INSERT INTO code_price_files VALUES(?,?,?,?,?)")
      .run(generation, sha256(r.fields.mrf_url).slice(0, 16), r.fields.sha256, r.source_id, r.id);
  }
  db.prepare("INSERT INTO code_price_postings SELECT ?, 'HCPCS:J2778',json_array(json_array(id,'J2778')) FROM code_price_files WHERE generation=? LIMIT 1")
    .run(generation, generation);
  db.prepare("UPDATE code_price_link_builds SET sealed=1 WHERE generation=?").run(generation);
  db.prepare("UPDATE code_price_link_release SET generation=?,revision=?").run(generation, revision);
  db.exec("INSERT INTO code_meanings VALUES(6,'HCPCS','J2778','{}'),(7,'HCPCS','J2778','{}')");
  const activate = (gen: number, rev = gen === 6 ? previous : release.glossary.revision) => {
    db.prepare("UPDATE code_meaning_release SET generation=?,revision=?,about=?")
      .run(gen, rev, JSON.stringify({ systems: release.glossary.systems }));
  };
  activate(6);
  env.VALLEY_FILING_INDEX_RELEASE = revision;
  const check = () => serveFilingIndex(request("?check=1"), env);
  return { ...f, release, activate, check };
}

test("the reviewed 7 bundle rechecks 6 only under migration 0017 and never reuses approval across flips", async t => {
  const { db, enableStamp, check, activate, sqlReads, reads } = transitionFixture(t);
  await unavailable(await check());
  enableStamp();
  sqlReads.splice(0);
  authority(await check(), "full");
  assert.deepEqual(sqlReads.splice(0), [{ stamp: true, rows: 1 }, { stamp: false, rows: 0 }, { stamp: false, rows: 77 }]);
  authority(await check(), "full");
  activate(7);
  db.exec(restamp);
  authority(await check(), "full");
  authority(await check(), "stamp");
  activate(6);
  authority(await check(), "full");
  db.exec(restamp);
  authority(await check(), "full");
  assert.equal(reads.bucket, 0);
});

test("an unreviewed pair, altered manifest or loss of authority cannot use the 6 transition", async t => {
  const { db, env, request, enableStamp, check, release, activate, onRead } = transitionFixture(t);
  enableStamp();
  authority(await check(), "full");
  for (const altered of [
    { ...release, version: { ...release.version, sha256: "a".repeat(64) } },
    { ...release, glossary: { ...release.glossary, revision: "a".repeat(64) } },
  ]) await unavailable(await serveFilingIndex(request("?check=1"), env, altered));
  activate(6, "b".repeat(64));
  await unavailable(await check());
  activate(5);
  await unavailable(await check());
  activate(6);
  for (const sql of [
    "UPDATE commons_sources SET publisher='Changed'",
    "UPDATE commons_records SET status='unavailable'",
    "UPDATE code_meaning_release SET about=json_set(about,'$.systems',json('[]'))",
    "UPDATE code_meanings SET body='{}' WHERE generation=6",
    "INSERT INTO filing_index_ineligible_pair SELECT g.generation,g.revision,l.generation,l.revision FROM code_meaning_release g CROSS JOIN code_price_link_release l",
  ]) {
    db.exec("SAVEPOINT bad");
    db.exec(sql);
    db.exec(restamp);
    await unavailable(await check());
    db.exec("ROLLBACK TO bad; RELEASE bad");
  }
  onRead((stage, stamp) => {
    if (!stamp && stage === "after") {
      onRead(() => {});
      db.exec("UPDATE commons_sources SET active=0");
      db.exec(restamp);
    }
  });
  await unavailable(await check());
  await unavailable(await check());
});
