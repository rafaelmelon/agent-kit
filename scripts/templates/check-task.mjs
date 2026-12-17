#!/usr/bin/env node
// check:task, added by agent-kit's /bootstrap-project: runs only the tests
// related to the files changed on this branch (committed, staged, unstaged and
// untracked). Usage: node scripts/check-task.mjs <vitest|jest>
// `--list` only prints the changed files, which is what the tests use.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const runner = process.argv[2];
const git = (...args) => {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
};

// The branch to compare with: origin's default, else the first of these that exists.
const exists = (ref) => git("rev-parse", "--verify", "-q", ref).trim() !== "";
const base = [git("rev-parse", "--abbrev-ref", "origin/HEAD").trim(), "origin/main", "main", "origin/master", "master"].find((ref) => ref && exists(ref));
if (!base) console.log("check:task: no base branch found (origin/HEAD, main, master): testing only uncommitted changes");
const changed = new Set(
  [base ? git("diff", "--name-only", `${base}...HEAD`) : "", git("diff", "--name-only", "HEAD"), git("ls-files", "--others", "--exclude-standard")]
    .join("\n")
    .split("\n")
    .filter((path) => path && existsSync(path)),
);

if (runner === "--list") {
  console.log([...changed].sort().join("\n"));
  process.exit(0);
}

if (!changed.size) {
  console.log("check:task: no changed files, nothing to test");
  process.exit(0);
}

const args =
  runner === "jest"
    ? ["jest", "--findRelatedTests", ...changed, "--passWithNoTests"]
    : ["vitest", "related", "--run", "--passWithNoTests", ...changed];
const result = spawnSync("npx", args, { stdio: "inherit", shell: process.platform === "win32" });
process.exit(result.status ?? 1);
