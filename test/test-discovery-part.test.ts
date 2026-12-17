import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
// @ts-expect-error The CI helper is plain JavaScript.
import { plan } from "../scripts/test-discovery-part.mjs";

const script: string = JSON.parse(readFileSync("package.json", "utf8")).scripts["test:discovery"];

test("the CI parts run every discovery test file exactly once, and the other commands once", () => {
  const files = script.split(/\s+/).filter((word) => word.endsWith(".test.ts"));
  for (const parts of [1, 2, 4]) {
    const { before, after, share } = plan(script, parts);
    assert.equal(share.length, parts);
    assert.deepEqual(share.flat().sort(), [...files].sort());
    const commands = script.split("&&").map((command) => command.trim());
    assert.equal(before.length + after.length + 1, commands.length);
    assert.ok(before.includes("npm run test:discovery:types"));
  }
});

test("the four CI parts are about equally long", () => {
  const { load } = plan(script, 4);
  assert.ok(Math.max(...load) - Math.min(...load) < 120, String(load));
});

test("a test:discovery script without one node --test command is refused", () => {
  assert.throws(() => plan("npm run a && npm run b", 2));
});
