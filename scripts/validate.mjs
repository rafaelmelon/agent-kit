#!/usr/bin/env node
// Repository checks (SPEC.md R1.1, R1.6, R7.3, R7.7, R10.3). Prints each
// violation as `file: [rule] message. Fix: hint` and exits 1 if there are any.
// Usage: node scripts/validate.mjs [--root <dir>]
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { formatViolation, runChecks } from "./lib/checks.mjs";

const index = process.argv.indexOf("--root");
const root = index === -1 ? process.cwd() : process.argv[index + 1];
if (!root || root.startsWith("--")) {
  console.error("usage: node scripts/validate.mjs [--root <dir>]");
  process.exit(2);
}

/** Tracked and untracked-but-not-ignored files; a plain walk outside git. */
function listFiles(dir) {
  try {
    const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return out.split("\0").filter((file) => file && existsSync(join(dir, file)));
  } catch {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.parentPath.split(sep).includes(".git"))
      .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"));
  }
}

const repo = {
  files: listFiles(root),
  read: (file) => readFileSync(join(root, file), "utf8"),
  exists: (file) => existsSync(join(root, file)),
};

const violations = runChecks(repo);
if (violations.length) {
  console.error(`validate: ${violations.length} violation(s)\n`);
  for (const v of violations) console.error(formatViolation(v));
  process.exit(1);
}
console.log(`validate: ${repo.files.length} files checked, no violations`);
