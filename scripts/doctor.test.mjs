import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KIT = fileURLToPath(new URL("./kit.mjs", import.meta.url));
const SECRET_FILE = ".env";
const SECRET = "sk-not-a-real-secret-123";

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), "doctor-"));
  t.after(() => {
    chmodSync(join(root, "ready", SECRET_FILE), 0o600);
    rmSync(root, { recursive: true, force: true });
  });
  const write = (path, text = "") => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  mkdirSync(join(root, "bare"));
  write("ready/AGENTS.md", "# Ready\n");
  write("ready/CLAUDE.md", "@AGENTS.md\n");
  write("ready/docs/SPEC.md", "# Ready\n");
  write("ready/.agent/handoff.md", "# Handoff\n");
  write("ready/.github/workflows/ci.yml", "on: push\n");
  write("ready/package.json", JSON.stringify({ scripts: { "check:fast": "x", "check:task": "x", "check:full": "x" } }));
  write(`ready/${SECRET_FILE}`, `TOKEN=${SECRET}\n`);
  chmodSync(join(root, "ready", SECRET_FILE), 0o000);
  execFileSync("git", ["init", "-q"], { cwd: join(root, "ready") });
  execFileSync("git", ["remote", "add", "origin", "git@github.com:someone/ready.git"], { cwd: join(root, "ready") });
  write("old/SPEC.md", "# Old\n");
  write("old/package.json", JSON.stringify({ scripts: { test: "vitest" } }));
  write("old/.agent/handoff.md", "# Handoff\n");
  const month = (Date.now() - 30 * 24 * 60 * 60 * 1000) / 1000;
  utimesSync(join(root, "old", ".agent", "handoff.md"), month, month);
  write("worktree/.git", "gitdir: /nowhere/.git/worktrees/worktree\n");
  mkdirSync(join(root, ".hidden"));
  return root;
}

const doctor = (...args) => spawnSync("node", [KIT, "doctor", ...args], { encoding: "utf8" });
const rowsOf = (root) => Object.fromEntries(JSON.parse(doctor(root, "--json").stdout).map((r) => [r.name, r]));

test("AC-KIT-008: doctor lists every visible subfolder with the readiness columns and exits 0", (t) => {
  const root = workspace(t);
  const run = doctor(root, "--json");
  assert.equal(run.status, 0, run.stderr);
  const rows = Object.fromEntries(JSON.parse(run.stdout).map((r) => [r.name, r]));
  assert.deepEqual(Object.keys(rows), ["bare", "old", "ready", "worktree"]);
  const { ready } = rows;
  assert.deepEqual(
    [ready.git, ready.agents, ready.claude, ready.spec, ready.handoffAge, ready.ci, ready.tiers.length, ready.repo],
    [true, true, true, "docs/SPEC.md", 0, true, 3, "someone/ready"],
  );
  assert.deepEqual(ready.flags, []);
  assert.deepEqual([rows.bare.git, rows.bare.spec, rows.bare.tiers], [false, null, null]);
  assert.equal(rows.worktree.git, true, "a .git file (worktree) counts as git");
  assert.ok(rows.old.flags.includes("handoff 30 days old"));
  const table = doctor(root);
  assert.equal(table.status, 0);
  assert.match(table.stdout, /^project\s+git\s+AGENTS\s+CLAUDE\s+spec\s+handoff\s+CI\s+checks\s+flags/);
});

test("AC-KIT-008: doctor never opens secret files", (t) => {
  const root = workspace(t);
  const run = doctor(root, "--json");
  assert.equal(run.status, 0, "an unreadable secret file does not make it fail");
  assert.doesNotMatch(run.stdout + run.stderr, new RegExp(SECRET));
});

test("AC-KIT-010: doctor flags a spec outside docs/SPEC.md, except agent-kit's own rule set", (t) => {
  const root = workspace(t);
  mkdirSync(join(root, "kit", ".claude-plugin"), { recursive: true });
  writeFileSync(join(root, "kit", ".claude-plugin", "plugin.json"), JSON.stringify({ name: "agent-kit" }));
  writeFileSync(join(root, "kit", "SPEC.md"), "# SPEC\n");
  const rows = rowsOf(root);
  assert.ok(rows.old.flags.includes("spec should be docs/SPEC.md"));
  assert.ok(!rows.kit.flags.includes("spec should be docs/SPEC.md"));
});

test("AC-KIT-018: doctor shows which projects lack the check tiers", (t) => {
  const root = workspace(t);
  assert.ok(rowsOf(root).old.flags.includes("missing check:fast, check:task, check:full"));
  assert.match(doctor(root).stdout, /\nold .* 0\/3 /);
});

test("doctor exits 2 with usage when the folder is missing or unreadable", () => {
  assert.equal(doctor().status, 2);
  const run = doctor("/no/such/folder");
  assert.equal(run.status, 2);
  assert.match(run.stderr, /Not a readable folder/);
});

test("AC-KIT-008: one unreadable project does not stop the table, and is shown as unreadable", (t) => {
  const root = workspace(t);
  const hidden = join(root, "locked", ".github", "workflows");
  mkdirSync(hidden, { recursive: true });
  writeFileSync(join(root, "locked", "AGENTS.md"), "# Locked\n");
  chmodSync(hidden, 0o000);
  try {
    const run = doctor(root, "--json");
    assert.equal(run.status, 0, run.stderr);
    const rows = Object.fromEntries(JSON.parse(run.stdout).map((r) => [r.name, r]));
    assert.ok(rows.locked.flags.includes("unreadable: CI"));
    assert.equal(rows.locked.agents, true, "what could be read is still shown");
    assert.deepEqual(rows.ready.flags, [], "the other projects are unaffected");
    assert.match(doctor(root).stdout, /locked .*unreadable: CI/);
  } finally {
    chmodSync(hidden, 0o700); // the workspace cleanup runs after this test
  }
});

test("AC-KIT-008: a folder that is a symlink to a project is listed", (t) => {
  const root = workspace(t);
  const target = mkdtempSync(join(tmpdir(), "doctor-target-"));
  t.after(() => rmSync(target, { recursive: true, force: true }));
  writeFileSync(join(target, "AGENTS.md"), "# Linked\n");
  symlinkSync(target, join(root, "linked"));
  symlinkSync(join(target, "AGENTS.md"), join(root, "a-file-link"));
  const rows = Object.fromEntries(JSON.parse(doctor(root, "--json").stdout).map((r) => [r.name, r]));
  assert.equal(rows.linked.agents, true);
  assert.equal(rows["a-file-link"], undefined, "a link to a file is not a project");
});

test("AC-KIT-029: doctor flags a handoff over the character budget, however few lines it has", (t) => {
  const root = workspace(t);
  writeFileSync(join(root, "ready", ".agent", "handoff.md"), "x".repeat(8000));
  assert.deepEqual(rowsOf(root).ready.flags, []);
  writeFileSync(join(root, "ready", ".agent", "handoff.md"), "x".repeat(8001));
  assert.deepEqual(rowsOf(root).ready.flags, ["handoff 8001 characters (max 8000)"]);
});
