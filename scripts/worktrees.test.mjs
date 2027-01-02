import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { closeCheck, formatCloseCheck, linkedWorktrees, mergedPr } from "./lib/worktrees.mjs";

const KIT = fileURLToPath(new URL("./kit.mjs", import.meta.url));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** A workspace with a project that has a real (local) remote, and one linked worktree on feat/a. */
function setup(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "worktrees-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = join(root, "workspace");
  const app = join(workspace, "app");
  mkdirSync(app, { recursive: true });
  git(root, "init", "-q", "--bare", "remote.git");
  git(app, "init", "-q", "-b", "main");
  writeFileSync(join(app, ".gitignore"), "local.db\n.agent/\n.claude/worktrees/\n");
  git(app, "add", ".");
  git(app, "commit", "-qm", "init");
  git(app, "remote", "add", "origin", join(root, "remote.git"));
  git(app, "push", "-q", "origin", "main");
  const copy = join(app, ".claude", "worktrees", "a");
  git(app, "worktree", "add", "-q", copy, "-b", "feat/a");
  const commit = (name) => {
    writeFileSync(join(copy, name), name);
    git(copy, "add", ".");
    git(copy, "commit", "-qm", name);
    return git(copy, "rev-parse", "HEAD");
  };
  return { root, workspace, app, copy, commit };
}

const none = { findMerged: () => null };

test("AC-KIT-048: a pushed, clean worktree has no blockers", (t) => {
  const { app, copy, commit } = setup(t);
  commit("one.txt");
  git(copy, "push", "-q", "origin", "feat/a");
  const check = closeCheck(copy, none);
  assert.deepEqual([check.blockers, check.ignored, check.linked, check.main, check.branch], [[], [], true, app, "feat/a"]);
});

test("AC-KIT-048: modified and untracked files block, even when the user's git config hides them", (t) => {
  const { app, copy } = setup(t);
  git(app, "config", "status.showUntrackedFiles", "no");
  writeFileSync(join(copy, "new file.txt"), "x");
  writeFileSync(join(copy, ".gitignore"), "local.db\n");
  const [blocker, ...rest] = closeCheck(copy, none).blockers;
  assert.match(blocker, /^uncommitted changes: .*\.gitignore.*new file\.txt/);
  assert.deepEqual(rest, []);
});

test("AC-KIT-048: commits that are neither pushed nor merged block; merged ones do not", (t) => {
  const { copy, commit } = setup(t);
  const head = commit("one.txt");
  assert.match(closeCheck(copy, none).blockers[0], /^1 commit\(s\) neither on a remote nor in a merged pull request$/);
  const pr = { number: 5, url: "https://github.com/someone/app/pull/5", headRefOid: head };
  const findMerged = (repo, worktree) => mergedPr(repo, worktree, () => [pr]);
  const merged = closeCheck(copy, { repo: "someone/app", findMerged });
  assert.deepEqual([merged.blockers, merged.merged], [[], pr]);
  commit("after-the-merge.txt");
  assert.match(closeCheck(copy, { repo: "someone/app", findMerged }).blockers[0], /^2 commit\(s\)/, "a commit added after the merge still blocks");
});

test("AC-KIT-048: when GitHub cannot be read, unpushed commits block and the reason says so", (t) => {
  const { copy, commit } = setup(t);
  commit("one.txt");
  const findMerged = () => {
    throw new Error("offline");
  };
  assert.match(closeCheck(copy, { repo: "someone/app", findMerged }).blockers[0], /GitHub could not be read/);
});

test("AC-KIT-048: ignored files are listed, because git deletes them with the worktree", (t) => {
  const { copy } = setup(t);
  mkdirSync(join(copy, ".agent"));
  writeFileSync(join(copy, ".agent", "handoff.md"), "# Handoff\n");
  writeFileSync(join(copy, "local.db"), "data");
  const check = closeCheck(copy, none);
  assert.deepEqual([check.blockers, check.ignored], [[], [".agent/", "local.db"]]);
  assert.match(formatCloseCheck(check), /would be deleted with the worktree:\n {2}\.agent\/\n {2}local\.db\n.*ask first/);
});

test("AC-KIT-048: the main checkout is never offered for removal", (t) => {
  const check = closeCheck(setup(t).app, none);
  assert.equal(check.linked, false);
  assert.match(formatCloseCheck(check), /main checkout: there is no worktree to remove/);
  assert.doesNotMatch(formatCloseCheck(check), /Nothing blocks the removal/);
});

test("AC-KIT-048: close-check exits 1 when blocked or unable to check, 0 when clear", (t) => {
  const { root, copy, commit } = setup(t);
  const run = (dir) => spawnSync("node", [KIT, "close-check", dir], { encoding: "utf8" });
  assert.equal(run(copy).status, 0);
  commit("one.txt");
  assert.equal(run(copy).status, 1);
  assert.match(run(copy).stdout, /BLOCKED: 1 commit/);
  const plain = run(root);
  assert.equal(plain.status, 1, "a folder outside git cannot be checked");
  assert.match(plain.stderr, /^BLOCKED: cannot check/);
  assert.equal(run("/no/such/folder").status, 2);
});

test("AC-KIT-052: doctor lists worktrees under their project, and flags a repository with no remote", (t) => {
  const { workspace, app } = setup(t);
  git(app, "worktree", "add", "-q", join(workspace, "app-b"), "-b", "feat/b");
  mkdirSync(join(workspace, "local"));
  git(join(workspace, "local"), "init", "-q");
  const out = spawnSync("node", [KIT, "doctor", workspace, "--json"], { encoding: "utf8" });
  const rows = Object.fromEntries(JSON.parse(out.stdout).map((row) => [row.name, row]));
  assert.deepEqual(Object.keys(rows), ["app", "local"]);
  assert.deepEqual(rows.app.worktrees.map((w) => w.branch).sort(), ["feat/a", "feat/b"]);
  assert.ok(rows.local.flags.includes("no remote"));
  assert.ok(!rows.app.flags.includes("no remote"));
  const table = spawnSync("node", [KIT, "doctor", workspace], { encoding: "utf8" }).stdout;
  assert.match(table, /\nworktrees:\n {2}app: app-b \(feat\/b\)\n {2}app: app\/\.claude\/worktrees\/a \(feat\/a\)/);
});

test("AC-KIT-052: a worktree whose repository is elsewhere keeps its row, labelled", (t) => {
  const { root, app } = setup(t);
  const other = join(root, "other");
  mkdirSync(other);
  git(app, "worktree", "add", "-q", join(other, "stray"), "-b", "feat/stray");
  const [row] = JSON.parse(spawnSync("node", [KIT, "doctor", other, "--json"], { encoding: "utf8" }).stdout);
  assert.ok(row.flags.includes(`worktree of ${app}`), row.flags.join("; "));
});

test("AC-KIT-053: digest lists squash-merged worktrees and repositories with no remote, and survives an unreadable one", (t) => {
  const { root, workspace, app, copy, commit } = setup(t);
  const head = commit("one.txt"); // never an ancestor of main: what a squash merge leaves
  git(app, "remote", "set-url", "origin", "git@github.com:someone/app.git");
  git(app, "worktree", "add", "-q", join(workspace, "app-open"), "-b", "feat/open");
  const locked = join(workspace, "locked");
  mkdirSync(locked);
  git(locked, "init", "-q");
  git(locked, "remote", "add", "origin", "git@github.com:someone/locked.git");
  mkdirSync(join(workspace, "local"));
  git(join(workspace, "local"), "init", "-q");
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.join(" ").includes("someone/locked")) process.exit(1);
const merged = args.includes("merged") && args.includes("feat/a");
if (args[0] === "repo") console.log('{"defaultBranchRef":null}');
else console.log(JSON.stringify(merged ? [{ number: 5, url: "https://github.com/someone/app/pull/5", headRefOid: "${head}" }] : []));
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  const run = spawnSync("node", [KIT, "digest", workspace], { encoding: "utf8", env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` } });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.includes(`## Worktrees already merged\n\n- ${copy}: [someone/app#5](https://github.com/someone/app/pull/5) is merged\n\n`), run.stdout);
  assert.match(run.stdout, /## Repositories with no remote\n\n- local: /);
  assert.match(run.stdout, /## Not readable\n\n- \[someone\/locked\]/);
});

test("linkedWorktrees leaves out the main checkout and reports a detached HEAD", (t) => {
  const { app, copy } = setup(t);
  git(copy, "checkout", "-q", "--detach");
  assert.deepEqual(linkedWorktrees(app), [{ path: copy, head: git(app, "rev-parse", "HEAD"), branch: null }]);
});

test("AC-KIT-048: a worktree with another one inside is blocked, because git would delete both", (t) => {
  const { app, copy } = setup(t);
  const inner = join(copy, ".claude", "worktrees", "inner");
  git(copy, "worktree", "add", "-q", inner, "-b", "feat/inner");
  writeFileSync(join(inner, "work.txt"), "unsaved");
  assert.deepEqual(closeCheck(copy, none).blockers, [`other worktrees inside it: ${inner}`]);
  assert.deepEqual(closeCheck(app, none).blockers, [], "the main checkout holds them by design");
});

const doctorRows = (folder) => JSON.parse(spawnSync("node", [KIT, "doctor", folder, "--json"], { encoding: "utf8" }).stdout);

test("AC-KIT-052: a worktree stays visible when its project was moved away or is not listed", (t) => {
  const { root, workspace, app } = setup(t);
  git(app, "worktree", "add", "-q", join(workspace, "app-b"), "-b", "feat/b");
  renameSync(app, join(workspace, ".app"));
  git(join(workspace, ".app"), "worktree", "repair", join(workspace, "app-b"));
  assert.deepEqual(doctorRows(workspace).map((row) => row.name), ["app-b"], "its project is a hidden folder");
  renameSync(join(workspace, ".app"), join(root, "moved"));
  assert.deepEqual(doctorRows(workspace).map((row) => row.name), ["app-b"], "its project is gone");
});

test("doctor still reads the remote of a repository with a separate git dir", (t) => {
  const { root } = setup(t);
  const folder = join(root, "separate");
  mkdirSync(join(folder, "app"), { recursive: true });
  git(join(folder, "app"), "init", "-q", `--separate-git-dir=${join(root, "data.git")}`);
  git(join(folder, "app"), "remote", "add", "origin", "git@github.com:someone/app.git");
  assert.equal(doctorRows(folder)[0].repo, "someone/app");
});
