import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import test from "node:test";
// @ts-expect-error The CI helper is plain JavaScript.
import { discoveryTempDir, runPart, plan } from "../scripts/test-discovery-part.mjs";

const scripts: Record<string, string> = JSON.parse(readFileSync("package.json", "utf8")).scripts;
const script = scripts["test:discovery:directory"]!;
const commands = script.split("&&").map((command) => command.trim());
const files = script.split(/\s+/).filter((word) => word.endsWith(".test.ts"));

function commandsForPart(layout: ReturnType<typeof plan>, part: number, concurrency?: string) {
  const calls: string[] = [];
  const result = runPart(layout, part, concurrency, (command: string) => {
    calls.push(command);
    return 0;
  });
  assert.equal(result, 0);
  return calls;
}

test("the CI parts run every discovery test file exactly once, and the other commands once", () => {
  for (const parts of [1, 2, 4]) {
    const layout = plan(script, parts);
    assert.equal(layout.share.length, parts);
    assert.deepEqual(layout.share.flat().sort(), [...files].sort());
    assert.equal(layout.before.length + layout.after.length + 1, commands.length);
    assert.ok(layout.before.includes("npm run test:discovery:types"));

    // Check the commands that actually launch, including retries with a different worker limit.
    for (const concurrency of ["1", "2"]) {
      const actual: string[] = [];
      for (let part = 1; part <= parts; part++) {
        const batch: string[] = commandsForPart(layout, part, concurrency);
        const tests = batch.filter((command) => command.startsWith("node "));
        assert.deepEqual(tests.flatMap((command) => command.split(" ").slice(5)).sort(),
          [...layout.share[part - 1]].sort());
        assert.deepEqual(batch, part === 1 ? [...layout.before, ...tests, ...layout.after] : tests);
        if (concurrency === "1") assert.equal(tests.length, 1);
        for (const command of tests) {
          assert.match(command, /^node --import tsx\/esm --test --test-concurrency=[12] test\//);
          if (concurrency === "1") assert.match(command, /--test-concurrency=1 /);
        }
        actual.push(...batch);
      }
      assert.deepEqual(actual.filter((command) => !command.startsWith("node ")),
        commands.filter((command) => !command.startsWith("node ")));
    }
  }
});

test("the four CI parts are about equally long", () => {
  const { load } = plan(script, 4);
  assert.ok(Math.max(...load) - Math.min(...load) < 120, String(load));
});

test("the local and CI entry points run the regional suite exactly once", () => {
  assert.equal(scripts.test, "npm run test:core && npm run test:discovery && npm run test:assistant");
  assert.equal(scripts["test:discovery"], "node scripts/test-discovery-part.mjs 1 1 && npm run test:regional-data");
  assert.ok(!script.includes("npm run test:regional-data"));
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const [verify, discovery] = workflow.split(/^  discovery:$/m);
  assert.equal(workflow.match(/test:regional-data|test-regional-data\.mjs/g)?.length, 1);
  assert.match(verify!, /^ {8}run: exec node scripts\/test-regional-data\.mjs$/m);
  assert.ok(verify?.includes("!cancelled() && steps.workspace.outcome == 'success'"));
  assert.match(verify!, /id: workspace[\s\S]*run: npm run policy:pdf:bootstrap/);
  assert.ok(discovery?.includes("part: [1, 2, 3, 4]"));
  assert.equal(discovery?.match(/^\s*run: node scripts\/test-discovery-part\.mjs \$\{\{ matrix\.part \}\} 4$/gm)?.length, 1);
  assert.ok(discovery?.includes("if: matrix.part == 1"));
  // Only the discovery step keeps its temporary files in memory.
  assert.equal(workflow.match(/TMPDIR:/g)?.length, 1);
  assert.match(discovery!, /DISCOVERY_TEST_TMPDIR: \$\{\{ vars\.DISCOVERY_TEST_TMPDIR \|\| 'auto' \}\}\n {8}run: node scripts\/test-discovery-part\.mjs/);
  assert.ok(discovery?.includes("python3 -B -m unittest discover -s ops -p 'test_daily*.py'"));
});

test("native pipeline checks run once alongside regional tests and stay mandatory", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const discovery = workflow.split(/^  discovery:$/m)[1]!;
  const [setup, audit] = discovery.split("      - name: Verify native pipelines against R and the issued releases");
  assert.ok(setup?.includes("id: workspace"));
  assert.ok(setup?.includes("run: node scripts/test-discovery-part.mjs"));
  assert.ok(audit);
  assert.ok(audit.includes("!cancelled() && matrix.part == 2 && steps.workspace.outcome == 'success'"));
  assert.ok(!audit.includes("continue-on-error: true"));
  for (const suite of ["test_prices.py", "test_services.py", "test_native_expansion.py", "test_tables.py"]) {
    assert.ok(audit.includes("/" + suite + '" -v'));
    assert.equal(workflow.split(suite).length, 2, suite);
  }
  assert.equal(audit.split("cargo test --offline --release --locked").length, 3);
});

test("time-sensitive, shared-output and unreviewed files stay serial", () => {
  const extended = script.replace("test/discovery-contracts.test.ts", "test/discovery-contracts.test.ts test/new.test.ts");
  const layout = plan(extended, 1);
  const actual: string[] = commandsForPart(layout, 1);
  const parallel = actual.find((command) => command.includes("--test-concurrency=2 "))!;
  assert.ok(parallel.includes("test/discovery-forum.test.ts"));
  assert.ok(parallel.includes("test/discovery-github.test.ts"));
  const serial = actual.find((command) => command.includes("--test-concurrency=1 "))!;
  for (const name of ["discovery-collection", "discovery-collector", "discovery-transport",
    "public-directory-opening-reads", "discovery-pubmed", "discovery-evidence", "new"]) {
    assert.ok(serial.includes(`test/${name}.test.ts`), name);
  }
  assert.deepEqual(commandsForPart(plan(script, 1), 1, "1"), commands);
});

test("a failed group still runs the other files, fails the job and blocks downstream checks", () => {
  const layout = plan(script, 1);
  const expected = commandsForPart(layout, 1);
  for (const failure of ["--test-concurrency=1", "--test-concurrency=2", "test:discovery:types"]) {
    const seen: string[] = [];
    const status = runPart(layout, 1, "2", (command: string) => {
      seen.push(command);
      return command.includes(failure) ? 3 : 0;
    });
    assert.equal(status, 3);
    const firstTest = layout.before.length;
    assert.deepEqual(seen, expected.slice(0, firstTest + (failure.startsWith("--") ? 2 : 0)));
  }
});

test("a test:discovery script without one node --test command is refused", () => {
  assert.throws(() => plan("npm run a && npm run b", 2));
  assert.throws(() => plan(script + " && node --test test/extra.test.ts", 2));
  assert.throws(() => plan(script.replace(files[0]!, files[1]!), 2));
  assert.throws(() => plan(script.replace(files[0]!, "test/extra.test.mjs"), 2));
  assert.throws(() => plan(script, 0));
  assert.throws(() => commandsForPart(plan(script, 4), 0));
  assert.throws(() => commandsForPart(plan(script, 4), 5));
  assert.throws(() => commandsForPart(plan(script, 4), 1, "8"));
});

test("automatic discovery scratch handles unavailable or full shared memory and respects overrides", () => {
  const room = 128 * 1024 * 1024;
  assert.equal(discoveryTempDir("auto", () => room), "/dev/shm");
  for (const code of ["ENOENT", "EACCES", "EROFS", "ENOSPC", "EDQUOT", "low"]) {
    const probes: string[] = [];
    assert.equal(discoveryTempDir("auto", (dir: string) => {
      probes.push(dir);
      if (probes.length === 2) return room;
      if (code === "low") return room - 1;
      throw Object.assign(new Error(code), { code });
    }), tmpdir());
    assert.deepEqual(probes, ["/dev/shm", tmpdir()]);
  }
  assert.throws(() => discoveryTempDir("auto", () => 0), /Insufficient/);
  assert.throws(() => discoveryTempDir("auto", () => { throw new Error("unexpected"); }), /unexpected/);
  assert.equal(discoveryTempDir("/tmp", (dir: string) => {
    assert.equal(dir, "/tmp");
    return room;
  }), "/tmp");
  assert.throws(() => discoveryTempDir("package.json"), /ENOTDIR/);
});

test("an unusable temporary directory fails before any test starts", () => {
  // An invalid part prevents a real test run even if the scratch check regresses.
  const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/test-discovery-part.mjs", "0", "4"], {
    encoding: "utf8", env: { ...process.env, DISCOVERY_TEST_TMPDIR: "/missing-discovery-tmp" },
  });
  assert.equal(status, 1);
  assert.match(stderr, /ENOENT.*missing-discovery-tmp/);
  assert.equal(stdout, "");
});
