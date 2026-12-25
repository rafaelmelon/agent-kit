// kit bootstrap: brings one project up to the kit's baseline. It only creates
// what is missing (AGENTS.md, CLAUDE.md, docs/SPEC.md) and
// never edits an existing file.
// A second run finds nothing to do and writes nothing.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { CANONICAL_SPEC, specLocation } from "./doctor.mjs";

const title = (dir) => basename(dir).replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const agentsSkeleton = (name) => `# ${name}

## What This Project Is

Describe the product in two or three sentences.

## Spec

The project spec lives in \`${CANONICAL_SPEC}\` (agent-kit SPEC.md R2.6). Keep it a
snapshot of what is true now.

## Checks

Name this project's type check, lint and test commands (agent-kit SPEC.md R6.4).
`;

const specSkeleton = (name) => `# ${name}

## Overview

What the product does and for whom.

## Acceptance criteria

Criteria use IDs \`AC-<PROJECT>-<NNN>\` (agent-kit SPEC.md R2.3).
`;

/** What bootstrap would do: files to create, notes, and whether git is missing. */
export function planBootstrap(dir) {
  const name = title(dir);
  const files = [];
  const notes = [];
  if (!existsSync(join(dir, "AGENTS.md"))) files.push({ path: "AGENTS.md", content: agentsSkeleton(name) });
  if (!existsSync(join(dir, "CLAUDE.md"))) files.push({ path: "CLAUDE.md", content: "@AGENTS.md\n" });
  const spec = specLocation(dir);
  if (!spec) files.push({ path: CANONICAL_SPEC, content: specSkeleton(name) });
  else if (spec !== CANONICAL_SPEC) notes.push(`spec found at ${spec === "both" ? "SPEC.md and docs/SPEC.md" : spec}: not moved; the canonical place is ${CANONICAL_SPEC}`);
  return { files, notes, gitMissing: !existsSync(join(dir, ".git")) };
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
  return written;
}

/** The plan as text for the user. */
export function formatPlan(plan) {
  const lines = [];
  if (plan.gitMissing) lines.push("git: not a repository (pass --git-init to run git init)");
  for (const f of plan.files) lines.push(`create ${f.path}`);
  for (const note of plan.notes) lines.push(`note: ${note}`);
  if (!plan.files.length) lines.push("nothing to do");
  return lines.join("\n");
}
