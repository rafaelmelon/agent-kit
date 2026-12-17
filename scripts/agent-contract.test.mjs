// Contract tests for the review and validation agents (issue #11). They read
// the agent prompts and fail when a rule the workflow depends on is removed.
// They do not run a model: behaviour is checked when the agents are used.
// The patterns match the current wording on purpose: when you reword one of
// these rules, update its pattern here in the same change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const section = (text, heading) => {
  const start = text.indexOf(heading);
  assert.notEqual(start, -1, `missing section "${heading}"`);
  const next = text.slice(start + heading.length).search(/\n#{2,3} /);
  return next === -1 ? text.slice(start) : text.slice(start, start + heading.length + next);
};

test("AC-KIT-021: review proves blocking findings with a failing test, labelled confirmed or plausible", () => {
  const prove = section(read(".claude/agents/review-agent.md"), "## Prove before you report");
  assert.match(prove, /smallest test that fails/);
  assert.match(prove, /run it against the PR head/);
  assert.match(prove, /`confirmed`.*failing output/s);
  assert.match(prove, /`plausible`.*why/s);
  assert.match(prove, /Never call a finding `confirmed` without a failing run/);
  assert.match(prove, /`plausible` blocking finding .* still blocks approval/s);
  assert.doesNotMatch(read(".claude/agents/review-agent.md"), /`verified`|`unverified`/);
});

test("AC-KIT-022: review runs proof tests in a throwaway worktree and leaves no trace", () => {
  const agent = read(".claude/agents/review-agent.md");
  const prove = section(agent, "## Prove before you report");
  assert.match(prove, /git fetch origin pull\/<n>\/head/);
  assert.match(prove, /a variable does not survive between calls/);
  assert.match(prove, /git worktree add --detach <tmp> <pr-head-sha>/);
  assert.match(prove, /git worktree remove --force <tmp> && git worktree prune/);
  assert.match(prove, /must match the first listing/);
  assert.match(section(agent, "## Constraints"), /Leave no trace: no commits, pushes or files on the PR branch/);
  assert.match(read(".claude/skills/review-pr/SKILL.md"), /leaves no commits, pushes or files on the PR branch/);
});

test("AC-KIT-023: validation checks AI debt and reports it", () => {
  const agent = read(".claude/agents/validation-agent.md");
  const debt = section(agent, "### 6. AI debt");
  for (const item of [/empty `catch`/, /`useEffect`.*cleanup/s, /timeout, empty input/, /npm view <name> name/, /not run, never as passed/, /"done" with no evidence/]) {
    assert.match(debt, item);
  }
  assert.match(debt, /`file:line`/);
  assert.match(agent, /^AI debt: +PASS \/ WARN \/ FAIL$/m);
});

test("the rules agree in SPEC, the Cursor rule and test-rules", () => {
  assert.match(read("SPEC.md"), /\| R8\.7 \|.*prove each blocking finding with a test that fails on the PR head, or label it plausible/);
  assert.match(read(".cursor/rules/30-guardrails.mdc"), /Prove each blocking\s+finding with a test that fails on the PR head/);
  assert.match(read(".claude/skills/test-rules/SKILL.md"), /A review finding is proven the same way/);
});
