import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compactInstructions, ensureExcluded, handoffContext, HOOK_LIMIT } from "./handoff.mjs";

const HOOK = fileURLToPath(new URL("./load-handoff.mjs", import.meta.url));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const start = (cwd, source = "startup") =>
  JSON.parse(execFileSync("node", [HOOK], { input: JSON.stringify({ cwd, source }), encoding: "utf8" })).hookSpecificOutput.additionalContext;

function folder(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "workspace-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function project(root, name, { repo = true, handoff = null } = {}) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  if (repo) git(dir, "init", "-q");
  if (handoff) write(dir, handoff);
  return dir;
}

function write(dir, text) {
  mkdirSync(join(dir, ".agent"), { recursive: true });
  writeFileSync(join(dir, ".agent", "handoff.md"), text);
}

test("AC-KIT-051: a workspace folder gets its projects, not the handoff it holds", (t) => {
  const root = folder(t);
  project(root, "app");
  project(root, "notes", { repo: false, handoff: "# Handoff\n" });
  mkdirSync(join(root, "downloads"));
  write(root, "# Handoff\n\nSomething unrelated.\n");
  const context = start(root);
  assert.match(context, /This folder is a workspace/);
  assert.match(context, /\n- app\n- notes\n\n/, "projects without git count, other folders do not");
  assert.doesNotMatch(context, /Something unrelated/);
  assert.match(context, /was not loaded\. Tell the user: it should move/);
  assert.match(start(root, "compact"), /^This conversation was just compacted\. Bring the handoff of the project/);
  assert.match(compactInstructions(root), /FIRST ACTION: rewrite the \.agent\/handoff\.md of the project worked on/);
});

test("AC-KIT-051: linked worktrees are not listed as projects", (t) => {
  const root = folder(t);
  const app = project(root, "app");
  project(root, "web");
  git(app, "commit", "-q", "--allow-empty", "-m", "init");
  git(app, "worktree", "add", "-q", join(root, "app-copy"), "-b", "feat/copy");
  assert.match(start(root), /\n- app\n- web\n\n/);
});

test("AC-KIT-051: a project gets its own handoff: a repository with others inside, or a folder without git", (t) => {
  const root = folder(t);
  const mono = project(root, "mono", { handoff: "# Handoff\n\nMono state.\n" });
  project(mono, "one");
  project(mono, "two");
  assert.match(start(mono), /Mono state\./);
  const plain = project(root, "plain", { repo: false, handoff: "# Handoff\n\nPlain state.\n" });
  project(plain, "checkout");
  assert.match(start(plain), /Plain state\./, "one project inside does not make it a workspace");
});

test("AC-KIT-051: a huge workspace still fits what a hook can deliver", (t) => {
  const root = folder(t);
  for (let i = 0; i < 70; i += 1) project(root, `project-${i}-${"x".repeat(60)}`, { repo: false, handoff: "# Handoff\n" });
  const context = start(root);
  assert.ok(context.length < HOOK_LIMIT, String(context.length));
  assert.match(context, /- and 10 more/);
});

test("a linked worktree uses the handoff of its main checkout, so removing it loses nothing", (t) => {
  const app = project(folder(t), "app", { handoff: "# Handoff\n\nMain state.\n" });
  git(app, "commit", "-q", "--allow-empty", "-m", "init");
  const copy = join(app, ".claude", "worktrees", "a");
  git(app, "worktree", "add", "-q", copy, "-b", "feat/a");
  const main = join(app, ".agent", "handoff.md");
  assert.match(start(copy), /Main state\./);
  assert.ok(start(copy).includes(`read and write the handoff of the main checkout, ${main}.`));
  assert.ok(start(copy, "compact").startsWith(`This conversation was just compacted. Bring ${main} up to date first`));
  assert.ok(compactInstructions(copy).includes(`FIRST ACTION: rewrite ${main}`));
  assert.doesNotMatch(start(copy), /also has its own/);
  write(copy, "# Handoff\n\nCopy state.\n");
  assert.match(start(copy), /This worktree also has its own \.agent\/handoff\.md: move what still matters/);
  write(app, "x".repeat(HOOK_LIMIT + 1));
  assert.ok(handoffContext(copy).includes(`Read ${main} in full`));
});

test("AC-KIT-050: .claude/worktrees/ stays out of git status, also where .agent/ was already excluded", (t) => {
  const app = project(folder(t), "app");
  writeFileSync(join(app, ".git", "info", "exclude"), ".agent/\n");
  git(app, "commit", "-q", "--allow-empty", "-m", "init");
  assert.equal(ensureExcluded(app), "added");
  assert.equal(ensureExcluded(app), "already");
  git(app, "worktree", "add", "-q", join(app, ".claude", "worktrees", "a"), "-b", "feat/a");
  assert.equal(git(app, "status", "--porcelain"), "");
});

test("AC-KIT-050: the exclude lines are written once, also from a subfolder or with .claude behind a symbolic link", (t) => {
  const root = folder(t);
  const count = (app) => readFileSync(join(app, ".git", "info", "exclude"), "utf8").split("\n").filter((line) => line === ".claude/worktrees/").length;
  const app = project(root, "app");
  mkdirSync(join(app, "packages"));
  const linked = project(root, "linked");
  mkdirSync(join(root, "shared"));
  symlinkSync(join(root, "shared"), join(linked, ".claude"));
  for (let i = 0; i < 3; i += 1) {
    ensureExcluded(join(app, "packages"));
    ensureExcluded(linked);
  }
  assert.deepEqual([count(app), count(linked)], [1, 1]);
});
