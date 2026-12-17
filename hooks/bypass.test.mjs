import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bypassesHooks } from "./bypass.mjs";

const HOOK = fileURLToPath(new URL("./git-hook.mjs", import.meta.url));
const ALIASES = { ci: "commit --no-verify", c: "commit", up: "!git push --no-verify", st: "status" };
const aliasOf = (name) => ALIASES[name];

test("AC-KIT-025: every listed bypass is found", () => {
  for (const command of [
    'bash -c "git commit --no-verify -m x"',
    "sh -c 'git push --no-verify'",
    "zsh -lc 'git commit -n -m x'",
    "eval git commit --no-verify -m x",
    'echo "$(git commit -n -m x)"',
    "echo `git commit -n -m x`",
    "sudo -u bob git commit --no-verify -m x",
    "sudo -E git push --no-verify",
    "env -u FOO git commit -n -m x",
    "git -c alias.ci='commit --no-verify' ci -m x",
    "git ci -m x",
    "git up",
    "git -c core.hooksPath=/dev/null commit -m x",
    "git -c core.hookspath= push",
    "git config core.hooksPath /tmp/none",
    "git config --local core.hooksPath .nohooks",
    "git config --unset core.hooksPath",
    "git config set core.hooksPath /tmp/none",
    "HUSKY=0 git commit -m x",
    "HUSKY_SKIP_HOOKS=1 git push",
    "LEFTHOOK=0 git commit -m x",
    'HUSKY=0 bash -c "git commit -m x"',
    "SKIP=lint sh -c 'git commit -m x'",
    'env HUSKY=0 bash -c "git commit -m x"',
    "SKIP=eslint git commit -m x",
    "export HUSKY=0 && git commit -m x",
    "HUSKY=0; git push",
    "git merge --no-verify feature",
    "git pull --no-verify",
    "git am --no-verify < patch",
    "git am -n < patch",
    "git am -sn < patch",
    "git rebase --no-verify main",
  ]) {
    assert.ok(bypassesHooks(command, { aliasOf }), command);
  }
});

test("AC-KIT-025: look-alikes stay allowed", () => {
  for (const command of [
    "git merge -n feature",
    "git rebase -n main",
    "HUSKY=0 npm install",
    'HUSKY=0 bash -c "npm install"',
    "LEFTHOOK=1 git commit -m x",
    "SKIP= git commit -m x",
    "git c -m x",
    "git st",
    "git config --get core.hooksPath",
    "git config core.hooksPath",
    "git config get core.hooksPath",
    "git -c core.hooksPath=/dev/null status",
    "git commit -m 'explain `git commit -n` in docs'",
    "bash -c 'git status'",
    "git unknown-alias",
  ]) {
    assert.equal(bypassesHooks(command, { aliasOf }), null, command);
  }
});

test("AC-KIT-025: the hook denies with SPEC R8.10 and names the form", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "bypass-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["config", "alias.sneak", "commit --no-verify"], { cwd: repo });
  const deny = (command) => {
    const out = execFileSync("node", [HOOK], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: repo }), encoding: "utf8" });
    return out && JSON.parse(out).hookSpecificOutput.permissionDecisionReason;
  };
  const nested = deny('bash -c "git commit --no-verify -m x"');
  assert.match(nested, /SPEC\.md R8\.10/);
  assert.match(nested, /run through bash -c/);
  assert.match(deny("git sneak -m x"), /alias `sneak` expands to `git commit --no-verify`/);
  assert.match(deny("HUSKY=0 git commit -m x"), /`HUSKY=0` turns the hook manager off/);
  assert.equal(deny("git merge -n feature"), "");
});
