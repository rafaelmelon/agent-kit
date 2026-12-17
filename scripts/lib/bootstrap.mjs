// kit bootstrap: brings one project up to the kit's baseline. It only creates
// what is missing (AGENTS.md, CLAUDE.md, docs/SPEC.md, the check tiers) and
// never edits an existing file's content other than adding package.json scripts.
// A second run finds nothing to do and writes nothing.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CANONICAL_SPEC, TIERS, packageScripts, specLocation } from "./doctor.mjs";

const CHECK_TASK = fileURLToPath(new URL("../templates/check-task.mjs", import.meta.url));
const CHECK_TASK_PATH = "scripts/check-task.mjs";

const title = (dir) => basename(dir).replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const agentsSkeleton = (name) => `# ${name}

## What This Project Is

Describe the product in two or three sentences.

## Spec

The project spec lives in \`${CANONICAL_SPEC}\` (agent-kit SPEC.md R2.6). Keep it a
snapshot of what is true now.

## Checks

- \`npm run check:fast\`: types and lint, while editing.
- \`npm run check:task\`: tests for the files that changed, before closing a task.
- \`npm run check:full\`: everything, as CI runs it.
`;

const specSkeleton = (name) => `# ${name}

## Overview

What the product does and for whom.

## Acceptance criteria

Criteria use IDs \`AC-<PROJECT>-<NNN>\` (agent-kit SPEC.md R2.3).
`;

function dependencies(dir) {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    return { ...pkg.dependencies, ...pkg.devDependencies };
  } catch {
    return {};
  }
}

/** The check tiers this project's existing tools support, as package.json scripts. */
export function deriveTiers(dir) {
  const scripts = packageScripts(dir);
  if (!scripts) return { tiers: {}, notes: ["no package.json: check tiers skipped"] };
  const deps = dependencies(dir);
  const notes = [];
  const lint = scripts.lint ? "npm run lint" : deps.next ? "next lint" : deps.eslint ? "eslint ." : null;
  const fastParts = [existsSync(join(dir, "tsconfig.json")) && "tsc --noEmit", lint].filter(Boolean);
  const runner = deps.vitest ? "vitest" : deps.jest ? "jest" : null;
  const tiers = {};
  if (fastParts.length) tiers["check:fast"] = fastParts.join(" && ");
  else notes.push("no type check or lint found: check:fast skipped");
  if (runner) tiers["check:task"] = `node ${CHECK_TASK_PATH} ${runner}`;
  else if (scripts.test) tiers["check:task"] = "npm test";
  else notes.push("no tests found: check:task skipped");
  const full = [(tiers["check:fast"] || scripts["check:fast"]) && "npm run check:fast", scripts.test && "npm test", scripts.build && "npm run build"].filter(Boolean);
  if (full.length) tiers["check:full"] = full.join(" && ");
  return { tiers, notes };
}

/** What bootstrap would do: files to create, scripts to add, notes, and whether git is missing. */
export function planBootstrap(dir) {
  const name = title(dir);
  const files = [];
  const notes = [];
  if (!existsSync(join(dir, "AGENTS.md"))) files.push({ path: "AGENTS.md", content: agentsSkeleton(name) });
  if (!existsSync(join(dir, "CLAUDE.md"))) files.push({ path: "CLAUDE.md", content: "@AGENTS.md\n" });
  const spec = specLocation(dir);
  if (!spec) files.push({ path: CANONICAL_SPEC, content: specSkeleton(name) });
  else if (spec !== CANONICAL_SPEC) notes.push(`spec found at ${spec === "both" ? "SPEC.md and docs/SPEC.md" : spec}: not moved; the canonical place is ${CANONICAL_SPEC}`);
  const existing = packageScripts(dir) ?? {};
  const derived = deriveTiers(dir);
  notes.push(...derived.notes);
  const scripts = Object.fromEntries(Object.entries(derived.tiers).filter(([key]) => !existing[key]));
  for (const key of TIERS) if (existing[key]) notes.push(`${key} already defined: kept`);
  if (scripts["check:task"]?.includes(CHECK_TASK_PATH) && !existsSync(join(dir, CHECK_TASK_PATH))) {
    files.push({ path: CHECK_TASK_PATH, content: readFileSync(CHECK_TASK, "utf8") });
  }
  return { files, scripts, notes, gitMissing: !existsSync(join(dir, ".git")) };
}

/** The index just past the `}` or `]` that closes the value starting at `start` (a string-aware scan). */
function valueEnd(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') {
      for (i += 1; i < text.length && text[i] !== '"'; i += text[i] === "\\" ? 2 : 1);
    } else if (c === "{" || c === "[") depth += 1;
    else if ((c === "}" || c === "]") && (depth -= 1) === 0) return i + 1;
  }
  return -1;
}

/** Where the top-level "scripts" object starts (the index of its `{`), or -1. */
function scriptsStart(text) {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') {
      const from = i;
      for (i += 1; i < text.length && text[i] !== '"'; i += text[i] === "\\" ? 2 : 1);
      const after = /^\s*:\s*\{/.exec(text.slice(i + 1));
      if (depth === 1 && text.slice(from, i + 1) === '"scripts"' && after) return i + 1 + after[0].length - 1;
    } else if (c === "{" || c === "[") depth += 1;
    else if (c === "}" || c === "]") depth -= 1;
  }
  return -1;
}

/**
 * Adds scripts to package.json by inserting text, so everything else in the
 * file (spacing, one-line arrays, key order) stays byte for byte as it was.
 */
function addScripts(dir, scripts) {
  const path = join(dir, "package.json");
  const text = readFileSync(path, "utf8");
  const multiline = text.trimEnd().includes("\n");
  const unit = /^([ \t]+)"/m.exec(text)?.[1] ?? "  ";
  const entries = Object.entries(scripts).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`);
  const lines = (indent) => (multiline ? `\n${indent}${entries.join(`,\n${indent}`)}` : ` ${entries.join(", ")} `);
  const open = scriptsStart(text);
  let out;
  if (open !== -1) {
    const end = valueEnd(text, open) - 1; // the closing brace
    const body = text.slice(open + 1, end);
    const last = body.trimEnd();
    const rest = body.slice(last.length);
    out = last.trim()
      ? `${text.slice(0, open + 1)}${last},${lines(unit + unit)}${rest}${text.slice(end)}`
      : `${text.slice(0, open + 1)}${lines(unit + unit)}${multiline ? `\n${unit}` : ""}${text.slice(end)}`;
  } else {
    const end = text.lastIndexOf("}");
    const head = text.slice(0, end).trimEnd();
    const block = `"scripts": {${lines(unit + unit)}${multiline ? `\n${unit}` : " "}}`;
    out = `${head}${head.endsWith("{") ? "" : ","}${multiline ? `\n${unit}` : " "}${block}${text.slice(head.length)}`;
  }
  JSON.parse(out); // never write a file that does not parse
  writeFileSync(path, out);
}

/** Applies a plan. Runs `git init` only when gitInit is true. Returns the paths it wrote. */
export function applyBootstrap(dir, plan, { gitInit = false } = {}) {
  const written = [];
  if (plan.gitMissing && gitInit) {
    execFileSync("git", ["init", "-q"], { cwd: dir });
    written.push(".git");
  }
  for (const file of plan.files) {
    mkdirSync(dirname(join(dir, file.path)), { recursive: true });
    writeFileSync(join(dir, file.path), file.content, { flag: "wx" });
    written.push(file.path);
  }
  if (Object.keys(plan.scripts).length) {
    addScripts(dir, plan.scripts);
    written.push("package.json");
  }
  return written;
}

/** The plan as text for the user. */
export function formatPlan(plan) {
  const lines = [];
  if (plan.gitMissing) lines.push("git: not a repository (pass --git-init to run git init)");
  for (const f of plan.files) lines.push(`create ${f.path}`);
  for (const [key, value] of Object.entries(plan.scripts)) lines.push(`add script ${key}: ${value}`);
  for (const note of plan.notes) lines.push(`note: ${note}`);
  const pending = plan.files.length || Object.keys(plan.scripts).length;
  if (!pending) lines.push("nothing to do");
  return lines.join("\n");
}
