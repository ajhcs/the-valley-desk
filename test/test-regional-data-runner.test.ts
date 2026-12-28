import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
// @ts-expect-error The CI helper is plain JavaScript.
import { plan } from "../scripts/test-regional-data.mjs";

const script: string = JSON.parse(readFileSync("package.json", "utf8")).scripts["test:regional-data"];
const runner = new URL("../scripts/test-regional-data.mjs", import.meta.url).href;

type Plan = { seed: string; python: string[]; node: string };

// Runs a small stand-in plan in a real runner process, with its own temporary directory.
function start(t: TestContext, commands: Plan, concurrency = "2") {
  const dir = mkdtempSync(join(tmpdir(), "runner-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const code = `import { runPlan } from ${JSON.stringify(runner)};
    process.exitCode = await runPlan(${JSON.stringify(commands)}, ${JSON.stringify(concurrency)});`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
    env: { ...process.env, TMPDIR: dir, MARKS: dir }, stdio: ["ignore", "pipe", "inherit"],
  });
  let log = "";
  child.stdout.setEncoding("utf8").on("data", (text: string) => { log += text; });
  const done = new Promise<{ status: number | null; log: string }>((resolve) =>
    child.once("close", (status) => resolve({ status, log })));
  return { child, dir, done };
}

async function until(ready: () => boolean) {
  while (!ready()) await sleep(20);
}

function alive(pid: number) {
  try {
    // A killed process can stay listed until init collects it.
    return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, "utf8"));
  } catch {
    return false;
  }
}

const pids = (dir: string) => readdirSync(dir).filter((name) => name.endsWith(".pid"))
  .map((name) => Number(readFileSync(join(dir, name), "utf8")));

// A shell whose grandchild ignores signals, as a stuck database process might.
const stubborn = (name: string) =>
  `(sh -c 'trap "" INT TERM; echo $$ > "$MARKS/${name}.tmp"; mv "$MARKS/${name}.tmp" "$MARKS/${name}.pid"; while :; do sleep 1; done' & wait)`;

test("the plan is exactly the package script", () => {
  const { seed, python, node }: Plan = plan(script);
  assert.equal([seed, ...python, node].join(" && "), script);
  assert.equal(python.length, 17);
  assert.throws(() => plan(script.replace("validate.py", "other.py")));
  assert.throws(() => plan(`${script} && python3 -B extra.py`));
  assert.throws(() => plan(script.replace("&& python3", "&& node other.mjs && python3")));
  assert.throws(() => plan(`${seed} && ${node}`));
});

test("Python and Node overlap after the seed check, with separate temporary directories", async (t) => {
  const { dir, done } = start(t, {
    seed: 'echo seed; test ! -e "$MARKS/node"',
    python: ['touch "$MARKS/python"; until test -e "$MARKS/node"; do sleep 0.02; done; echo "py $TMPDIR"', "echo second"],
    node: 'touch "$MARKS/node"; until test -e "$MARKS/python"; do sleep 0.02; done; echo "js $TMPDIR"',
  });
  const { status, log } = await done;
  assert.equal(status, 0);
  assert.match(log, /seed\n[\s\S]*py .*\/regional-\w+\/python\n[\s\S]*second\n[\s\S]*js .*\/runner-\w+\n$/);
  assert.deepEqual(readdirSync(dir).sort(), ["node", "python"]);
});

test("the serial fallback keeps the package order and stops at the first failure", async (t) => {
  const { status, log } = await start(t, { seed: "echo a", python: ["echo b", "echo c; exit 7"], node: "echo d" }, "1").done;
  assert.equal(status, 7);
  assert.deepEqual(log.split("\n").filter((line) => /^[a-d]$/.test(line)), ["a", "b", "c"]);
  assert.notEqual((await start(t, { seed: "true", python: ["true"], node: "true" }, "3").done).status, 0);
});

test("a failure on either side keeps its code and both logs", async (t) => {
  const python = await start(t, { seed: "true", python: ["echo one; exit 41", "echo skipped-group"], node: "sleep 0.2; echo two" }).done;
  assert.equal(python.status, 41);
  assert.match(python.log, /one\nExit 41: [\s\S]*\ntwo\n/);
  assert.ok(!python.log.includes("\nskipped-group"));
  const node = await start(t, { seed: "true", python: ["sleep 0.2", "echo one"], node: "echo two; exit 42" }).done;
  assert.equal(node.status, 42);
  assert.match(node.log, /\none\n[\s\S]*\ntwo\nExit 42: /);
  const seed = await start(t, { seed: "exit 43", python: ["echo one"], node: "echo two" }).done;
  assert.equal(seed.status, 43);
  assert.doesNotMatch(seed.log, /\n(one|two)\n/);
});

test("a command that dies early fails the run and leaves no descendants", async (t) => {
  const dies = `${stubborn("left")} & until test -e "$MARKS/left.pid"; do sleep 0.02; done; kill -KILL $$`;
  for (const plan of [{ seed: "true", python: [dies], node: "true" }, { seed: "true", python: ["true"], node: dies }]) {
    const { dir, done } = start(t, plan);
    const { status, log } = await done;
    assert.equal(status, 137);
    assert.match(log, /Stopped processes left behind/);
    const [pid] = pids(dir);
    await until(() => !alive(pid!));
    assert.deepEqual(readdirSync(dir), ["left.pid"]);
  }
});

test("cancelling stops every descendant on both sides and removes the scratch files", async (t) => {
  for (const [signal, status] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
    const { child, dir, done } = start(t, {
      seed: "true", python: [stubborn("python"), "echo later-group"],
      // In one case Node's own shell also ignores signals and has to be killed after the grace period.
      node: `${signal === "SIGTERM" ? 'trap "" INT; ' : ""}echo partial; ${stubborn("node")}`,
    });
    await until(() => child.exitCode !== null ||
      existsSync(join(dir, "python.pid")) && existsSync(join(dir, "node.pid")));
    child.kill(signal);
    const result = await done;
    assert.equal(result.status, status);
    assert.match(result.log, /\npartial\n/);
    assert.doesNotMatch(result.log, /\nlater-group\n/);
    for (const pid of pids(dir)) await until(() => !alive(pid));
    assert.deepEqual(readdirSync(dir).sort(), ["node.pid", "python.pid"]);
  }
});

test("cancelling during the seed check starts nothing else, even if the check passes", async (t) => {
  const { child, dir, done } = start(t, {
    seed: 'trap "touch $MARKS/cleaned; exit 0" INT; touch "$MARKS/ready"; while :; do sleep 0.02; done',
    python: ["echo python-ran"], node: "echo node-ran",
  });
  await until(() => child.exitCode !== null || existsSync(join(dir, "ready")));
  child.kill("SIGINT");
  child.kill("SIGTERM");
  const { status, log } = await done;
  assert.ok(status === 130 || status === 143);
  assert.doesNotMatch(log, /\n(python|node)-ran\n/);
  assert.deepEqual(readdirSync(dir).sort(), ["cleaned", "ready"]);
});
