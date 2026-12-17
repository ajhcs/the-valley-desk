// Runs one part of `npm run test:discovery`, so CI can run the parts side by side.
//   node scripts/test-discovery-part.mjs <part> <parts>
// The test files and the other commands come from the test:discovery script itself, so a file or
// check added there is covered here too. Part 1 also runs the commands before and after the test
// files. Each part runs its files one at a time, as test:discovery does.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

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
// Part 1's other commands, mostly the regional data tests.
const otherCommands = 160;

export function plan(script, parts) {
  const commands = script.split("&&").map((command) => command.trim());
  const tests = commands.filter((command) => command.startsWith("node ") && command.includes(" --test "));
  if (tests.length !== 1) throw new Error("test:discovery should have exactly one node --test command");
  const words = tests[0].split(/\s+/);
  const files = words.filter((word) => word.endsWith(".test.ts"));
  const runner = words.filter((word) => !word.endsWith(".test.ts"));
  if (files.length < 2 || new Set(files).size !== files.length) throw new Error("unexpected test file list");
  const load = Array.from({ length: parts }, (_, part) => (part === 0 ? otherCommands : 0));
  const share = Array.from({ length: parts }, () => []);
  const weight = (file) => seconds[file] ?? 5;
  // Longest first, each to the least loaded part; ties go to the lower part, so the plan is stable.
  for (const file of [...files].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))) {
    const part = load.indexOf(Math.min(...load));
    load[part] += weight(file);
    share[part].push(file);
  }
  // Keep test:discovery's own order inside each part.
  for (const list of share) list.sort((a, b) => files.indexOf(a) - files.indexOf(b));
  const at = commands.indexOf(tests[0]);
  return { before: commands.slice(0, at), after: commands.slice(at + 1), runner, share, load };
}

function run(command) {
  console.log(`\n> ${command}`);
  const result = spawnSync(command, { shell: true, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [part, parts] = process.argv.slice(2).map(Number);
  if (!Number.isInteger(parts) || parts < 1 || !Number.isInteger(part) || part < 1 || part > parts) {
    console.error("usage: node scripts/test-discovery-part.mjs <part> <parts>");
    process.exit(2);
  }
  const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const { before, after, runner, share, load } = plan(scripts["test:discovery"], parts);
  console.log(`Part ${part} of ${parts}: ${share[part - 1].length} test files, about ${load[part - 1]} s on GitHub`);
  if (part === 1) before.forEach(run);
  if (share[part - 1].length) run([...runner, ...share[part - 1]].join(" "));
  if (part === 1) after.forEach(run);
}
