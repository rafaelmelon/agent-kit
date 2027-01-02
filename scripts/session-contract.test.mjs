// Contract tests for reviews, sessions and closing a task (issue #28). They read
// the texts and run no model. When you reword a rule, update its pattern here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const docs = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "*.md", "*.mdc"], { cwd: root, encoding: "utf8" })
  .split("\n")
  .filter((file) => file && existsSync(new URL(`../${file}`, import.meta.url)));

test("AC-KIT-046: /review-pr hands the review to one subagent without the conversation, and opens no session", () => {
  const skill = read(".claude/skills/review-pr/SKILL.md");
  assert.match(skill, /start exactly one subagent with fresh context \(a general-purpose one, never a fork of this conversation\) and do not open a session/);
  assert.match(skill, /Do not give it your opinion of the change or this conversation/);
  assert.match(skill, /Start no other agent or session, and post nothing/);
  assert.match(skill, /A second round gets a new subagent/);
  assert.match(skill, /No subagents in this tool:.*recommend a fresh session/);
  assert.match(skill, /Post it as a GitHub review only after they approve the text/);
});

test("AC-KIT-047: SPEC holds the session rules", () => {
  const spec = read("SPEC.md");
  assert.match(spec, /\| R8\.4 \|.*stay until the PR is merged or closed/);
  assert.match(spec, /\| R8\.7 \|.*one subagent with fresh context \(a new session only where the tool has no subagents\)/);
  assert.match(spec, /\| R11\.7 \|.*does not open more.*proposes closing it.*in the session that wrote the change/);
  assert.match(spec, /\| R11\.8 \|.*handoff first, then the worktree, then the session.*user's confirmation/);
});

test("AC-KIT-047: a fresh session for a review is only ever the fallback", () => {
  assert.ok(docs.length > 20, "the file list is not empty");
  const found = docs.flatMap((file) =>
    read(file)
      .split(/\n\s*\n|\n(?=\s*(?:[-|]|\d+\.) )/)
      .filter((block) => /fresh (session|chat)/i.test(block) && !/no subagents|without subagents|subagents are not available/i.test(block))
      .map((block) => `${file}: ${block.trim().slice(0, 80)}`),
  );
  assert.deepEqual(found, []);
});

test("AC-KIT-049: /close-task saves the handoff, then asks, then removes and archives", () => {
  const skill = read(".claude/skills/close-task/SKILL.md");
  const order = ["1. **Check.**", "2. **Save the state.**", "3. **Ask once.**", "4. **Remove the worktree,** only after that yes", "5. **Archive the session,** only after that yes"].map((step) => skill.indexOf(step));
  assert.ok(!order.includes(-1), `a step is missing: ${order}`);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.match(skill, /kit\.mjs close-check <worktree>/);
  assert.match(skill, /every ignored file the check listed/);
  assert.match(skill, /Use `git worktree remove --force`/);
  assert.match(skill, /"go ahead" from before this question, is not a yes/);
  assert.ok(existsSync(new URL("../scripts/kit.mjs", import.meta.url)), "the command it names exists");
});

test("AC-KIT-050: every guide creates worktrees inside the project, except the throwaway review checkout", () => {
  const added = docs.flatMap((file) => [...read(file).matchAll(/git worktree add .*/g)].map((match) => ({ file, command: match[0] })));
  assert.ok(added.length >= 2);
  const outside = added.filter(({ command }) => !command.includes(" .claude/worktrees/") && !command.startsWith("git worktree add --detach <tmp>"));
  assert.deepEqual(outside, []);
  assert.match(read("SPEC.md"), /\| R8\.3 \|.*`<project>\/\.claude\/worktrees\/`/);
});

test("the weekly cleanup only proposes", () => {
  assert.match(read("docs/workflow.md"), /### Weekly cleanup review[\s\S]*Do not archive, move or delete anything/);
});
