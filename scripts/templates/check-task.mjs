#!/usr/bin/env node
// check:task, added by agent-kit's /bootstrap-project: runs only the tests
// related to the files changed on this branch (committed, staged, unstaged and
// untracked). Usage: node scripts/check-task.mjs <vitest|jest>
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

const base = git("rev-parse", "--abbrev-ref", "origin/HEAD").trim() || "main";
const changed = new Set(
  [git("diff", "--name-only", `${base}...HEAD`), git("diff", "--name-only", "HEAD"), git("ls-files", "--others", "--exclude-standard")]
    .join("\n")
    .split("\n")
    .filter((path) => path && existsSync(path)),
);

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
