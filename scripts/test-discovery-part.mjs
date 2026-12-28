// Local discovery runs one part. CI distributes the same directory command over four jobs.
// The regional tests run separately in both cases, via test:discovery or the CI verify job.
import { mkdtempSync, readFileSync, rmdirSync, statfsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Seconds each slow file took on GitHub (run 50158980482, 17 December 2026). Others count as 5.
const seconds = {
  "test/discovery-collection.test.ts": 196,
  "test/discovery-forum.test.ts": 163,
  "test/discovery-github.test.ts": 160,
  "test/discovery-crossref.test.ts": 155,
  "test/discovery-reference-label-binding.test.ts": 110,
  "test/discovery-transport.test.ts": 97,
  "test/discovery-arxiv.test.ts": 91,
  "test/discovery-forum-currentness.test.ts": 87,
  "test/discovery-institutional.test.ts": 74,
  "test/discovery-reference-case-binding.test.ts": 65,
  "test/discovery-evidence.test.ts": 26,
  "test/discovery-pubmed.test.ts": 17,
  "test/discovery-evaluation.test.ts": 15,
  "test/public-directory-research.test.ts": 13,
};

// Only independent, process-isolated files may overlap. The D1 tests here use fresh
// non-persistent databases and either no snapshots or process-specific filenames.
// Keep shared outputs, wall-clock assertions and all new files serial by default.
const independent = new Set([
  "test/discovery-arxiv.test.ts",
  "test/discovery-crossref.test.ts",
  "test/discovery-evaluation.test.ts",
  "test/discovery-forum.test.ts",
  "test/discovery-forum-currentness.test.ts",
  "test/discovery-github.test.ts",
  "test/discovery-institutional.test.ts",
  "test/discovery-reference-case-binding.test.ts",
  "test/discovery-reference-label-binding.test.ts",
]);

export function plan(script, parts) {
  const commands = script.split("&&").map((command) => command.trim());
  const tests = commands.filter((command) => command.startsWith("node ") && command.includes(" --test "));
  if (tests.length !== 1) throw new Error("expected exactly one node --test command");
  const at = commands.indexOf(tests[0]);
  const runner = "node --import tsx/esm --test --test-concurrency=1";
  if (!tests[0].startsWith(runner + " ")) throw new Error("unexpected discovery runner");
  const files = tests[0].slice(runner.length).trim().split(/\s+/);
  if (files.length < 2 || new Set(files).size !== files.length ||
      files.some((file) => !/^test\/[\w.-]+\.test\.ts$/.test(file))) {
    throw new Error("unexpected test file list");
  }
  if (!Number.isInteger(parts) || parts < 1 || parts > files.length) throw new Error("invalid part count");

  // Always assign files the same way, even if one job is retried with concurrency 1.
  // Part 1 has daily refresh and directory checks (~22 s in run 51840375214).
  const load = Array.from({ length: parts }, (_, i) => i === 0 && parts > 1 ? 22 : 0);
  const lanes = Array.from({ length: parts }, () => [0, 0]);
  const share = Array.from({ length: parts }, () => []);
  const weight = (file) => seconds[file] ?? 5;
  for (const file of [...files].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))) {
    const part = load.indexOf(Math.min(...load));
    share[part].push(file);
    if (independent.has(file)) {
      const lane = lanes[part];
      const previous = Math.max(...lane);
      lane[lane.indexOf(Math.min(...lane))] += weight(file);
      load[part] += Math.max(...lane) - previous;
    } else {
      load[part] += weight(file);
    }
  }
  for (const list of share) list.sort((a, b) => files.indexOf(a) - files.indexOf(b));
  return { before: commands.slice(0, at), after: commands.slice(at + 1), runner, share, load };
}

export function runPart({ before, after, runner, share }, part, concurrency = "2", run = runCommand) {
  if (!Number.isInteger(part) || part < 1 || part > share.length) throw new Error("invalid part");
  if (concurrency !== "1" && concurrency !== "2") throw new Error("DISCOVERY_TEST_CONCURRENCY must be 1 or 2");
  const files = share[part - 1];
  const serial = files.filter((file) => concurrency === "1" || !independent.has(file));
  const parallel = files.filter((file) => concurrency === "2" && independent.has(file));
  function checks(commands) {
    if (part === 1) {
      for (const command of commands) {
        const status = run(command);
        if (status !== 0) return status;
      }
    }
    return 0;
  }

  const setup = checks(before);
  if (setup) return setup;
  // As with a single node --test invocation, finish all files after a test failure.
  const serialStatus = serial.length ? run([runner, ...serial].join(" ")) : 0;
  const parallelRunner = runner.replace("--test-concurrency=1", "--test-concurrency=2");
  const parallelStatus = parallel.length ? run([parallelRunner, ...parallel].join(" ")) : 0;
  return serialStatus || parallelStatus || checks(after);
}

function runCommand(command) {
  console.log(`\n> ${command}`);
  const result = spawnSync(command, { shell: true, stdio: "inherit" });
  return result.status ?? 1;
}

function availableBytes(dir) {
  // A permission check alone can succeed for a file, or on a full filesystem.
  rmdirSync(mkdtempSync(join(dir, "discovery-probe-")));
  const { bavail, bsize } = statfsSync(dir);
  return bavail * bsize;
}

export function discoveryTempDir(setting, available = availableBytes) {
  // Peak use was 56 MiB in local trials. Leave room for variation across runners.
  const minimum = 128 * 1024 * 1024;
  if (setting === "auto") {
    try {
      if (available("/dev/shm") >= minimum) return "/dev/shm";
    } catch (error) {
      if (!["ENOENT", "ENOTDIR", "EACCES", "EPERM", "EROFS", "ENOSPC", "EDQUOT"].includes(error.code)) throw error;
    }
  }
  const dir = setting && setting !== "auto" ? setting : tmpdir();
  const free = available(dir);
  if (free <= 0 || (setting === "auto" && free < minimum)) {
    throw new Error("Insufficient temporary space for discovery tests");
  }
  return dir;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const setting = process.env.DISCOVERY_TEST_TMPDIR;
  process.env.TMPDIR = discoveryTempDir(setting);
  if (setting) console.log("Discovery scratch:", process.env.TMPDIR === "/dev/shm" ? "/dev/shm" : "other directory");
  const [part, parts] = process.argv.slice(2).map(Number);
  const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const layout = plan(scripts["test:discovery:directory"], parts);
  console.log(`Part ${part} of ${parts}`);
  process.exitCode = runPart(layout, part, process.env.DISCOVERY_TEST_CONCURRENCY);
}
