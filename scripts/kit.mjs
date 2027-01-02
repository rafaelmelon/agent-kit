#!/usr/bin/env node
// kit: workspace tools for agent-kit. No dependencies, no model calls.
//   kit doctor <folder> [--stale-days N] [--json]   readiness of every project in a folder
//   kit bootstrap <project> [--apply] [--git-init]  bring one project up to the baseline (dry run by default)
//   kit digest <folder> [--stale-days N] [--out FILE]  open PRs, failing CI, stale handoffs and leftovers, as Markdown
//   kit close-check <worktree> [--json]             what removing a worktree would lose; exits 1 when something blocks it
import { statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { applyBootstrap, formatPlan, planBootstrap } from "./lib/bootstrap.mjs";
import { collect, formatDigest } from "./lib/digest.mjs";
import { formatTable, githubRepo, scan } from "./lib/doctor.mjs";
import { closeCheck, formatCloseCheck } from "./lib/worktrees.mjs";

const USAGE = `Usage:
  node scripts/kit.mjs doctor <folder> [--stale-days N] [--json]
  node scripts/kit.mjs bootstrap <project> [--apply] [--git-init]
  node scripts/kit.mjs digest <folder> [--stale-days N] [--out FILE]
  node scripts/kit.mjs close-check <worktree> [--json]`;

function fail(message) {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(2);
}

function parse(argv) {
  const [command, ...rest] = argv;
  const options = { command, target: null, json: false, apply: false, gitInit: false, staleDays: 14, out: null };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--json") options.json = true;
    else if (arg === "--apply") options.apply = true;
    else if (arg === "--git-init") options.gitInit = true;
    else if (arg === "--out") {
      options.out = rest[++i];
      if (!options.out) fail("--out needs a file path");
    } else if (arg === "--stale-days") {
      options.staleDays = Number(rest[++i]);
      if (!Number.isFinite(options.staleDays) || options.staleDays < 0) fail("--stale-days needs a number of days");
    } else if (arg.startsWith("-")) fail(`Unknown option ${arg}`);
    else if (!options.target) options.target = arg;
    else fail(`Unexpected argument ${arg}`);
  }
  return options;
}

function directory(target) {
  if (!target) fail("Missing folder");
  const path = resolve(target);
  try {
    if (statSync(path).isDirectory()) return path;
  } catch {
    // reported below
  }
  return fail(`Not a readable folder: ${target}`);
}

const options = parse(process.argv.slice(2));
if (options.command === "doctor") {
  const rows = scan(directory(options.target), { staleDays: options.staleDays });
  console.log(options.json ? JSON.stringify(rows, null, 2) : formatTable(rows));
} else if (options.command === "bootstrap") {
  const dir = directory(options.target);
  const plan = planBootstrap(dir);
  console.log(formatPlan(plan));
  if (options.apply) {
    const written = applyBootstrap(dir, plan, { gitInit: options.gitInit });
    console.log(written.length ? `\nwrote: ${written.join(", ")}` : "\nwrote nothing");
  } else if (plan.files.length || (plan.gitMissing && options.gitInit)) {
    console.log("\ndry run: pass --apply to write");
  }
} else if (options.command === "digest") {
  const markdown = formatDigest(collect(directory(options.target), { staleDays: options.staleDays }));
  if (options.out) {
    try {
      writeFileSync(resolve(options.out), `${markdown}\n`);
    } catch (error) {
      console.error(`Cannot write ${options.out}: ${error.code ?? error.message}`);
      process.exit(2);
    }
    console.log(`digest written to ${resolve(options.out)}`);
  } else console.log(markdown);
} else if (options.command === "close-check") {
  const dir = directory(options.target);
  let check;
  try {
    check = closeCheck(dir, { repo: githubRepo(dir) });
  } catch (error) {
    console.error(`BLOCKED: cannot check ${dir}: ${error.message.split("\n")[0]}`);
    process.exit(1);
  }
  console.log(options.json ? JSON.stringify(check, null, 2) : formatCloseCheck(check));
  if (check.blockers.length) process.exitCode = 1;
} else {
  fail(options.command ? `Unknown command ${options.command}` : "Missing command");
}
