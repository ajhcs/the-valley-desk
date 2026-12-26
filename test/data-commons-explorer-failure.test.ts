import test from "node:test";
import assert from "node:assert/strict";
import { serveCommonsApi } from "../src/data/commons";

test("a failed explorer read returns a redacted 503 and never uses an unverified cache entry", async () => {
  const origin = "https://example.org";
  const request = new Request(origin + "/api/data/v1/explorer");
  const stmt = { bind() { return this; }, async all(): Promise<never> { throw Error("D1 DB is overloaded. Private text"); } };
  const env = { VALLEY_DATA_DB: { prepare() { return stmt; } }, CF_VERSION_METADATA: { id: "build" } };
  let matches = 0, writes = 0;
  const store = {
    async match() { matches++; return new Response("withdrawn data"); },
    async put() { writes++; },
  };
  for (const cache of [{}, { store }]) {
    const result = await serveCommonsApi(request, env, origin, cache);
    assert.equal(result.status, 503);
    assert.equal(result.headers.get("cache-control"), "no-store");
    const body = await result.json();
    assert.equal(body.error, "commons_unavailable");
    assert.doesNotMatch(JSON.stringify(body), /Private text|withdrawn data/);
  }
  assert.deepEqual([matches, writes], [0, 0]);
});
