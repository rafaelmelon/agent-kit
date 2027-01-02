import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatDigest } from "./lib/digest.mjs";

const KIT = fileURLToPath(new URL("./kit.mjs", import.meta.url));
const DAYS = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();

// A stand-in for `gh`: fixed answers per repository, and a failure for one of them.
const FAKE_GH = `#!/usr/bin/env node
const args = process.argv.slice(2);
const repo = args[args.indexOf("--repo") + 1];
const data = ${JSON.stringify({
  "someone/busy": {
    prs: [
      { number: 7, title: "Add login", url: "https://github.com/someone/busy/pull/7", createdAt: DAYS(3), isDraft: false },
      { number: 9, title: "Wip cache", url: "https://github.com/someone/busy/pull/9", createdAt: DAYS(1), isDraft: true },
    ],
    run: { conclusion: "failure", url: "https://github.com/someone/busy/actions/runs/1", displayTitle: "ci" },
  },
  "someone/calm": { prs: [], run: { conclusion: "success", url: "https://github.com/someone/calm/actions/runs/2", displayTitle: "ci" } },
})};
if (repo === "someone/locked") {
  console.error("HTTP 404: Not Found");
  process.exit(1);
}
const entry = data[repo];
if (args[0] === "pr") console.log(JSON.stringify(entry.prs));
else if (args[0] === "repo") console.log(JSON.stringify({ defaultBranchRef: { name: "main" } }));
else if (args[0] === "run") console.log(JSON.stringify([entry.run]));
else process.exit(1);
`;

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "digest-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), FAKE_GH);
  chmodSync(join(bin, "gh"), 0o755);
  const workspace = join(root, "workspace");
  const project = (name, repo, handoffDays) => {
    const dir = join(workspace, name);
    mkdirSync(join(dir, ".agent"), { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: dir });
    if (repo) execFileSync("git", ["remote", "add", "origin", `git@github.com:${repo}.git`], { cwd: dir });
    if (handoffDays !== null) {
      const file = join(dir, ".agent", "handoff.md");
      writeFileSync(file, "# Handoff\n");
      const when = (Date.now() - handoffDays * 24 * 60 * 60 * 1000) / 1000;
      utimesSync(file, when, when);
    }
  };
  project("busy-app", "someone/busy", 30);
  project("calm-app", "someone/calm", 2);
  project("locked-app", "someone/locked", null);
  project("local-only", null, 40);
  return { root, workspace, env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` } };
}

const digest = (env, ...args) => spawnSync("node", [KIT, "digest", ...args], { env, encoding: "utf8" });

test("AC-KIT-011: one command lists PRs, failing CI and stale handoffs with full URLs", (t) => {
  const { workspace, env } = setup(t);
  const run = digest(env, workspace);
  assert.equal(run.status, 0, run.stderr);
  const out = run.stdout;
  assert.match(out, /^# Portfolio digest, \d{4}-\d{2}-\d{2}\n/);
  assert.match(out, /3 GitHub repositories found/);
  assert.match(out, /\[someone\/busy#7 Add login\]\(https:\/\/github\.com\/someone\/busy\/pull\/7\): 3 days old/);
  assert.match(out, /\[someone\/busy#9 Wip cache\]\(https:\/\/github\.com\/someone\/busy\/pull\/9\): 1 days old, draft/);
  assert.match(out, /## Failing CI on the default branch\n\n- \[someone\/busy\]\(https:\/\/github\.com\/someone\/busy\/actions\/runs\/1\): the last run on `main` failed \(ci\)/);
  assert.doesNotMatch(out, /someone\/calm\]\(https:\/\/github\.com\/someone\/calm\/actions/, "a passing repository is not listed");
  assert.match(out, /- \[busy-app\]\(https:\/\/github\.com\/someone\/busy\): handoff 30 days old/);
  assert.match(out, /- local-only: handoff 40 days old/);
  assert.doesNotMatch(out, /calm-app\]/, "a fresh handoff is not stale");
});

test("AC-KIT-011: a repository gh cannot read is listed, and the digest goes on", (t) => {
  const { workspace, env } = setup(t);
  const run = digest(env, workspace);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /## Not readable\n\n- \[someone\/locked\]\(https:\/\/github\.com\/someone\/locked\)/);
  assert.match(run.stdout, /someone\/busy#7/, "the other repositories are still read");
});

test("AC-KIT-011: --out writes the digest to a file, --stale-days changes the limit", (t) => {
  const { root, workspace, env } = setup(t);
  const file = join(root, "out", "digest.md");
  mkdirSync(dirname(file));
  const run = digest(env, workspace, "--out", file, "--stale-days", "35");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /digest written to/);
  const text = readFileSync(file, "utf8");
  assert.doesNotMatch(text, /busy-app\]/, "30 days is not stale at a 35-day limit");
  assert.match(text, /- local-only: handoff 40 days old/);
});

test("AC-KIT-011: a quiet workspace says None, and a bad folder exits 2", (t) => {
  const { root, env } = setup(t);
  const empty = join(root, "empty");
  mkdirSync(empty);
  const run = digest(env, empty);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /## Open pull requests\n\nNone\./);
  assert.equal(digest(env, "/no/such/folder").status, 2);
  assert.equal(digest(env).status, 2);
});

test("AC-KIT-011: a title cannot inject a link into the digest", () => {
  const evil = "x](https://evil.example) [y";
  const report = {
    prs: [{ repo: "a/b", number: 1, title: evil, url: "https://github.com/a/b/pull/1", days: 2, isDraft: false }],
    failing: [{ repo: "a/b", branch: "main", conclusion: "failure", url: "https://github.com/a/b/actions/runs/1", displayTitle: `${evil}\nnext line` }],
    stale: [{ name: evil, days: 20, url: null }],
    merged: [],
    noRemote: [],
    unreadable: [],
    repos: 1,
    staleDays: 14,
  };
  const out = formatDigest(report, "2026-12-18");
  assert.ok(out.includes("[a/b#1 x\\](https://evil.example) \\[y](https://github.com/a/b/pull/1)"), out);
  assert.ok(out.includes("(x\\](https://evil.example) \\[y next line)"), "the failing-CI title and its newline are neutralised too");
  assert.ok(out.includes("- x\\](https://evil.example) \\[y: handoff 20 days old"));
  assert.equal(out.match(/\]\(https:\/\/evil\.example\)/g).length, 3, "the text is only escaped, never turned into a link target");
});

test("AC-KIT-011: --out into a missing folder is one line and exit 2, not a stack trace", (t) => {
  const { root, workspace, env } = setup(t);
  const run = digest(env, workspace, "--out", join(root, "no-such-dir", "digest.md"));
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^Cannot write .*digest\.md: ENOENT\n$/);
  assert.doesNotMatch(run.stderr, /\bat .*\(.*:\d+:\d+\)/);
});
