#!/usr/bin/env node
// Commit guard for CI (SPEC.md R8.10): judges `<base>...HEAD` with the same
// rules as the plugin hook, and exits 1 when it finds anything.
// Usage: node scripts/guard.mjs [--base origin/main] [--cwd <dir>]
import { collectChanges, rangeMessage } from "../hooks/guard-diff.mjs";
import { findings, formatFindings } from "../hooks/guard.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
}

const base = option("--base", "origin/main");
const cwd = option("--cwd", process.cwd());

let list;
try {
  const changes = collectChanges({ cwd, mode: "range", base });
  list = findings(changes, { message: rangeMessage({ cwd, base }) });
} catch (error) {
  console.error(`guard: cannot diff against ${base}: ${error.message.split("\n")[0]}`);
  process.exit(2);
}

if (list.length) {
  console.error(`guard: ${list.length} finding(s) against ${base} (SPEC.md R8.10)\n`);
  console.error(formatFindings(list));
  console.error("\nFix the code, or mark an intended exception: `guard-allow: <reason>` on the line, or a `Guard-Allow: <path>: <reason>` commit trailer for a whole file.");
  process.exit(1);
}
console.log(`guard: no findings against ${base}`);
