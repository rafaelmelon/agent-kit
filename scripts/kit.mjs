#!/usr/bin/env node
// kit: workspace tools for agent-kit. No dependencies, no model calls.
//   kit doctor <folder> [--stale-days N] [--json]   readiness of every project in a folder
//   kit bootstrap <project> [--apply] [--git-init]  bring one project up to the baseline (dry run by default)
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { applyBootstrap, formatPlan, planBootstrap } from "./lib/bootstrap.mjs";
import { formatTable, scan } from "./lib/doctor.mjs";

const USAGE = `Usage:
  node scripts/kit.mjs doctor <folder> [--stale-days N] [--json]
  node scripts/kit.mjs bootstrap <project> [--apply] [--git-init]`;

function fail(message) {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(2);
}

function parse(argv) {
  const [command, ...rest] = argv;
  const options = { command, target: null, json: false, apply: false, gitInit: false, staleDays: 14 };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--json") options.json = true;
    else if (arg === "--apply") options.apply = true;
    else if (arg === "--git-init") options.gitInit = true;
    else if (arg === "--stale-days") {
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
  } else if (plan.files.length || Object.keys(plan.scripts).length || (plan.gitMissing && options.gitInit)) {
    console.log("\ndry run: pass --apply to write");
  }
} else {
  fail(options.command ? `Unknown command ${options.command}` : "Missing command");
}
