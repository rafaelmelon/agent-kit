import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { bypassesHooks } from "./bypass.mjs";
import { commitOptions, gitCalls, splitSegments } from "./git-command.mjs";

const HOOK = fileURLToPath(new URL("./git-hook.mjs", import.meta.url));
const run = (event, env = {}) =>
  execFileSync("node", [HOOK], { input: typeof event === "string" ? event : JSON.stringify(event), env: { ...process.env, ...env } }).toString();
const bash = (command) => ({ tool_name: "Bash", tool_input: { command }, cwd: process.cwd() });

test("commands that skip git hooks are blocked", () => {
  for (const command of [
    "git commit --no-verify -m wip",
    "git commit -n -m wip",
    "git commit -nm wip",
    "git commit -anm wip",
    "git commit -am wip --no-verify",
    "git commit --no-verif -m wip",
    "git push --no-verify",
    "git push origin main --no-verify",
    "npm test && git commit --no-verify -m x",
    "git status; git commit -n",
    "echo ok | git commit -n -F -",
    "HUSKY_DEBUG=1 git commit --no-verify -m x",
    "git -C /tmp/repo commit --no-verify -m x",
    "git -c user.name=x commit -n -m x",
    "/usr/bin/git commit --no-verify",
    "(cd sub && git commit -n -m x)",
    "git commit \\\n  --no-verify -m x",
  ]) {
    assert.ok(bypassesHooks(command), command);
  }
});

test("commands that keep git hooks run are allowed", () => {
  for (const command of [
    "git commit -m wip",
    "git commit -am wip",
    "git commit -m \"--no-verify\"",
    "git commit -m '-n'",
    "git commit -mn",
    "git commit -uno -m x",
    "git commit --no-verify --verify -m x",
    "git push -n",
    "git push --dry-run origin main",
    "git push -o --no-verify",
    "echo git commit --no-verify",
    "grep -- --no-verify README.md",
    "git log --no-verify",
    "git commit -m \"$(cat <<'EOF'\nfix: skip --no-verify\nEOF\n)\"",
    "cat <<EOF\ngit commit --no-verify\nEOF\necho done",
    "# git commit --no-verify\ngit status",
    "git commit -- --no-verify",
  ]) {
    assert.equal(bypassesHooks(command), null, command);
  }
});

test("the parser honours quotes, separators and directories", () => {
  assert.deepEqual(splitSegments(`a "b c" 'd;e' && f | g; h`), [["a", "b c", "d;e"], ["f"], ["g"], ["h"]]);
  assert.deepEqual(splitSegments("make 2>&1 && ls &> out"), [["make", "2>&1"], ["ls", "&>", "out"]]);
  const calls = gitCalls("cd app && git -C web commit -m x", "/repo");
  assert.equal(calls[0].cwd, "/repo/app/web");
  assert.equal(calls[0].sub, "commit");
  assert.equal(gitCalls("ls && npm test").length, 0);
});

test("commit options give the mode and the message", () => {
  assert.deepEqual(commitOptions(["-m", "one", "-m", "two"]).messages, ["one", "two"]);
  assert.equal(commitOptions(["--message=inline"]).messages[0], "inline");
  assert.equal(commitOptions(["-am", "x"]).all, true);
  assert.equal(commitOptions(["--amend", "--no-edit"]).amend, true);
  assert.equal(commitOptions(["-m", "x", "src/a.ts"]).paths, true);
  assert.equal(commitOptions(["-F", "msg.txt"]).messageFile, true);
  assert.equal(commitOptions(["-m", "x"]).paths, false);
});

test("the hook denies --no-verify naming R8.10, even with the guard off", () => {
  for (const env of [{}, { AGENT_KIT_GUARD: "off" }]) {
    const out = JSON.parse(run(bash("git commit --no-verify -m x"), env));
    assert.equal(out.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /R8\.10/);
  }
});

test("the hook prints nothing for other commands, other tools and invalid input", () => {
  assert.equal(run(bash("git push -n")), "");
  assert.equal(run(bash("ls -la")), "");
  assert.equal(run({ tool_name: "Read", tool_input: { file_path: "git" } }), "");
  assert.equal(run("not json"), "");
});
