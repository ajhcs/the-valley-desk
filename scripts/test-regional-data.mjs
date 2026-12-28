// CI runs the Python groups of test:regional-data alongside its Node command. The package
// script stays the only list of tests and is still the everyday local command.
// REGIONAL_TEST_CONCURRENCY=1 runs everything serially, in the package script's order.
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

export function plan(script) {
  const [seed, ...rest] = script.split("&&").map((command) => command.trim());
  const node = rest.pop();
  if (seed !== "python3 -B scripts/regional-data/validate.py") throw new Error("expected seed validation first");
  if (!node?.startsWith("node --import tsx/esm --test --test-concurrency=1 ")) {
    throw new Error("expected one serial node --test command last");
  }
  if (!rest.length || rest.some((command) => !command.startsWith("python3 -B "))) {
    throw new Error("expected only Python groups between seed validation and Node");
  }
  return { seed, python: rest, node };
}

// Resolves to the first failure's exit code, or 128 + the signal number.
export async function runPlan({ seed, python, node }, concurrency = "2") {
  if (concurrency !== "1" && concurrency !== "2") throw new Error("REGIONAL_TEST_CONCURRENCY must be 1 or 2");
  const scratch = mkdtempSync(join(tmpdir(), "regional-"));
  const running = new Set();
  let interrupted = 0;
  let forced;

  // Each command leads its own process group, so its descendants can be stopped with it.
  function kill(group, signal) {
    try {
      process.kill(-group, signal);
      return true;
    } catch (error) {
      if (error.code === "ESRCH") return false;
      throw error;
    }
  }
  function stop(signal) {
    // A repeated signal must not interrupt the cleanup the first one started.
    if (interrupted) return;
    interrupted = 128 + constants.signals[signal];
    // Python only removes its temporary directories, some of them in the checkout, on SIGINT.
    for (const group of running) kill(group, "SIGINT");
    // GitHub follows its cancellation signal with SIGTERM after 7.5 seconds.
    forced = setTimeout(() => { for (const group of running) kill(group, "SIGKILL"); }, 3000);
  }
  function run(command, output = "inherit", env = process.env) {
    if (interrupted) return Promise.resolve(interrupted);
    return new Promise((resolve) => {
      const child = spawn(command, {
        shell: true, cwd: root, detached: true, stdio: ["ignore", output, output], env,
      });
      if (child.pid) running.add(child.pid);
      child.once("error", (error) => {
        console.error(error);
        resolve(1);
      });
      child.once("exit", (code, signal) => {
        running.delete(child.pid);
        if (kill(child.pid, "SIGKILL")) console.log(`Stopped processes left behind by: ${command}`);
        resolve(code ?? 128 + constants.signals[signal]);
      });
    });
  }
  // As with && in the package script, a failure skips the rest of its own list.
  async function runAll(commands, env) {
    for (const command of commands) {
      console.log(`\n> ${command}`);
      const status = await run(command, "inherit", env);
      if (status) {
        console.log(`Exit ${status}: ${command}`);
        return status;
      }
    }
    return 0;
  }
  // Python logs live. Node's log is held back so the two never mix, and is always printed.
  // Python gets its own temporary directory. Node keeps the default one, where earlier CI
  // steps have already filled the tsx cache.
  async function runOverlapped() {
    const TMPDIR = join(scratch, "python");
    mkdirSync(TMPDIR);
    const path = join(scratch, "node.log");
    const log = openSync(path, "w");
    const nodeRun = run(node, log);
    const pythonStatus = await runAll(python, { ...process.env, TMPDIR });
    const nodeStatus = await nodeRun;
    closeSync(log);
    console.log(`\n> ${node}`);
    process.stdout.write(readFileSync(path));
    if (nodeStatus) console.log(`Exit ${nodeStatus}: ${node}`);
    return pythonStatus || nodeStatus;
  }

  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const signal of signals) process.on(signal, stop);
  try {
    const status = concurrency === "1"
      ? await runAll([seed, ...python, node])
      : await runAll([seed]) || await runOverlapped();
    return interrupted || status;
  } finally {
    clearTimeout(forced);
    for (const signal of signals) process.off(signal, stop);
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  process.exitCode = await runPlan(plan(scripts["test:regional-data"]), process.env.REGIONAL_TEST_CONCURRENCY);
}
