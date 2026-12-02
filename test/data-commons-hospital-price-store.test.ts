import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import test from "node:test";
import { createHospitalPriceReader } from "../src/data/hospital-price-store";

const hash = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
test("price release objects require the pinned index, exact range and content digest", async () => {
  const key = "hospital-prices/v1/files/example/rows/0.json.gz";
  const object = gzipSync('{"amount":"97.9104"}');
  const index = gzipSync(JSON.stringify({ [key]: [0, 7, object.length, hash(object)] }));
  const release = { version: 1, tag: "hospital-prices-" + "a".repeat(24), bucketHashes: Array(32).fill(hash(index)) };
  let indexRequests = 0;
  let status = 206;
  let data: Uint8Array = object;
  const read = createHospitalPriceReader(release, async (url, init) => {
    if (String(url).endsWith(".bin")) {
      indexRequests++;
      return new Response(index);
    }
    assert.equal(new Headers(init?.headers).get("Range"), `bytes=7-${object.length + 6}`);
    return new Response(Uint8Array.from(data), { status, headers: { "content-range": `bytes 7-${object.length + 6}/999` } });
  });
  assert.deepEqual(Buffer.from((await read(key))!), object);
  assert.deepEqual(Buffer.from((await read(key))!), object);
  assert.equal(indexRequests, 1);
  assert.equal(await read("hospital-prices/v1/unknown"), null);
  status = 200;
  await assert.rejects(read(key), /range unavailable/);
  status = 206;
  data = new Uint8Array(object.length);
  await assert.rejects(read(key), /verification failed/);
  const alteredIndex = createHospitalPriceReader({ ...release, bucketHashes: Array(32).fill("0".repeat(64)) }, async () => new Response(index));
  await assert.rejects(alteredIndex(key), /index verification failed/);
});
