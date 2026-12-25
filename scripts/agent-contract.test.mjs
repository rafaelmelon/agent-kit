// Contract tests for the agent prompts, skills and SPEC rules (issues #11, #8). They read
// the agent prompts and fail when a rule the workflow depends on is removed.
// They do not run a model: behaviour is checked when the agents are used.
// The patterns match the current wording on purpose: when you reword one of
// these rules, update its pattern here in the same change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const section = (text, heading) => {
  const start = text.indexOf(heading);
  assert.notEqual(start, -1, `missing section "${heading}"`);
  const next = text.slice(start + heading.length).search(/\n#{2,3} /);
  return next === -1 ? text.slice(start) : text.slice(start, start + heading.length + next);
};

const REVIEW = ".claude/skills/review-pr/SKILL.md";

test("AC-KIT-021: review proves blocking findings with a failing test, labelled confirmed or plausible", () => {
  const prove = section(read(REVIEW), "## Prove before you report");
  assert.match(prove, /smallest test that fails/);
  assert.match(prove, /run it against the PR head/);
  assert.match(prove, /`confirmed`.*failing output/s);
  assert.match(prove, /`plausible`.*why/s);
  assert.match(prove, /Never call a finding `confirmed` without a failing run/);
  assert.match(prove, /`plausible` blocking finding .* still blocks approval/s);
  assert.doesNotMatch(read(REVIEW), /`verified`|`unverified`/);
});

test("AC-KIT-022: review runs proof tests in a throwaway worktree and leaves no trace", () => {
  const skill = read(REVIEW);
  const prove = section(skill, "## Prove before you report");
  assert.match(prove, /git fetch origin pull\/<n>\/head/);
  assert.match(prove, /variable does not survive between calls/);
  assert.match(prove, /git worktree add --detach <tmp> <pr-head-sha>/);
  assert.match(prove, /git worktree remove --force <tmp> && git worktree prune/);
  assert.match(prove, /must match the first listing/);
  assert.match(section(skill, "## Never"), /Leave a trace: no commits, pushes or files on the PR branch/);
  assert.match(section(skill, "## Never"), /Proof tests live only in the throwaway worktree/);
});

test("AC-KIT-023, AC-KIT-042: the review checks AI debt and performance, and reports it", () => {
  const skill = read(REVIEW);
  const debt = section(skill, "## AI debt");
  for (const item of [/empty `catch`/, /`useEffect`.*cleanup/s, /timeout, empty input/, /npm view <name> name/, /not run, never as passed/, /"done" with no evidence/]) {
    assert.match(debt, item);
  }
  assert.match(debt, /`file:line`/);
  assert.match(section(skill, "## Review checklist"), /Performance: no N\+1 queries, no missing index/);
  assert.match(section(skill, "## Review checklist"), /Personal data is not logged.*known vulnerabilities \(`npm audit`\)/s);
});

test("the rules agree in SPEC, the Cursor rule and test-rules", () => {
  assert.match(read("SPEC.md"), /\| R8\.7 \|.*prove each blocking finding with a test that fails on the PR head, or label it plausible/);
  assert.match(read(".cursor/rules/30-guardrails.mdc"), /Prove each blocking\s+finding with a test that fails on the PR head/);
  assert.match(read(".claude/skills/test-rules/SKILL.md"), /A review finding is proven the same way/);
});

test("AC-KIT-010: SPEC R2 names docs/SPEC.md as the one place for a project spec", () => {
  const spec = read("SPEC.md");
  assert.match(spec, /\| R2\.6 \| A project's spec lives in `docs\/SPEC\.md`\./);
  assert.match(read(".claude/skills/update-spec/SKILL.md"), /`docs\/SPEC\.md` \(the canonical place, `SPEC\.md` R2\.6\)/);
  assert.match(read(".claude/skills/plan-issue/SKILL.md"), /`docs\/SPEC\.md` \(`SPEC\.md` R2\.6\)/);
});

test("AC-KIT-045: SPEC R6.4 asks for the checks a project already has, and /bootstrap-project asks before writing", () => {
  assert.match(read("SPEC.md"), /\| R6\.4 \| Run the checks the project already has: type check and lint while editing, the tests related to the change/);
  const skill = read(".claude/skills/bootstrap-project/SKILL.md");
  assert.match(skill, /Never run it without a yes/);
  assert.match(skill, /Run `git init`, or write any file, without the user's confirmation/);
  assert.match(read(".claude/agents/build-agent.md"), /the project's own type check, lint and the tests related to the change \(`SPEC\.md` R6\.4\)/);
});

test("AC-KIT-011: workflow.md shows the digest command and how to schedule it for free", () => {
  const doc = read("docs/workflow.md");
  const digest = section(doc, "### Weekly portfolio digest");
  assert.match(digest, /scripts\/kit\.mjs digest <workspace-folder> --out ~\/digest\.md/);
  assert.match(digest, /# cron \(crontab -e\): Mondays at 09:00/);
  assert.match(digest, /launchd/);
  assert.match(digest, /<key>Weekday<\/key><integer>1<\/integer><key>Hour<\/key><integer>9<\/integer><key>Minute<\/key><integer>0<\/integer>/);
  assert.match(digest, /<string>\/opt\/homebrew\/bin\/node<\/string>/);
  assert.match(digest, /only the newest\nrun on the default branch/);
  assert.match(digest, /each run is a model run and counts against your plan's usage/);
});

test("AC-KIT-010: the Cursor rule lists /bootstrap-project, and the divergence agent reads docs/SPEC.md", () => {
  assert.match(read(".cursor/rules/10-workflow.mdc"), /- `\/bootstrap-project`: bring a project to the baseline/);
  assert.match(read(".claude/agents/spec-divergence-agent.md"), /`docs\/SPEC\.md` \(the canonical place, `SPEC\.md` R2\.6\)/);
});

// Lifecycle skills and /deploy (issue #9). The behaviour with a real model is checked by using them.
const NEW_SKILLS = ["debugging", "doubt-driven", "source-driven", "interview-me", "deploy"];

test("AC-KIT-012: each new skill has its folder name, a 'Use when' trigger and stays in the size budget", () => {
  for (const name of NEW_SKILLS) {
    const text = read(`.claude/skills/${name}/SKILL.md`);
    const front = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(text);
    assert.ok(front, `${name}: frontmatter`);
    assert.equal(front[1], name);
    assert.match(front[2], /\bUse when\b/, `${name}: description needs a "Use when" trigger`);
    assert.ok(Buffer.byteLength(text) <= 8000, `${name}: over the 8,000-byte budget`);
  }
  assert.match(read(".claude/skills/debugging/SKILL.md"), /watch it fail for the reason you stated/);
  assert.match(read(".claude/skills/doubt-driven/SKILL.md"), /ask the user first/);
  assert.match(read(".claude/skills/source-driven/SKILL.md"), /A redirect to another domain, a mirror, or a page you could not load is \*unverified\*/);
  assert.match(read(".claude/skills/interview-me/SKILL.md"), /One question at a time/);
  assert.match(read(".claude/skills/interview-me/SKILL.md"), /Create nothing before that/);
});

test("AC-KIT-013: /deploy never deploys to production without a confirmation that names the commit, and reports the URL", () => {
  const deploy = read(".claude/skills/deploy/SKILL.md");
  assert.match(deploy, /Production, only on an explicit confirmation/);
  assert.match(deploy, /names the project, the commit SHA and the target/);
  assert.match(deploy, /"Go ahead" said earlier, or approval of the plan, is not a yes/);
  assert.match(deploy, /Never run `vercel --prod` or `vercel promote` without it/);
  assert.match(deploy, /Report the deployment URL/);
  assert.match(deploy, /Deploy to production, promote a deployment or roll back without a confirmation that names the commit/);
});

test("AC-KIT-019: /deploy says 'shipped' only when the live site serves the deployed commit", () => {
  const deploy = read(".claude/skills/deploy/SKILL.md");
  assert.match(deploy, /vercel inspect <production-domain> --json/);
  assert.match(deploy, /A different SHA:\*\* report the mismatch with both SHAs/);
  assert.match(deploy, /Do not say "shipped"/);
  assert.match(deploy, /No SHA in the metadata/);
  assert.match(deploy, /Say "shipped" only when step 4 confirmed the SHA/);
  assert.match(deploy, /Say "shipped" without confirming that the live site serves the commit/);
});

test("AC-KIT-020: prod-logs-check is registered on haiku and reports its window, lines read and missing logs", () => {
  const plugin = JSON.parse(read(".claude-plugin/plugin.json"));
  assert.ok(plugin.agents.includes("./.claude/agents/prod-logs-check.md"));
  const agent = read(".claude/agents/prod-logs-check.md");
  assert.match(agent, /^model: haiku$/m);
  assert.match(agent, /\*\*Window:\*\* from `<start>` to `<now>`/);
  assert.match(agent, /\*\*Lines read:\*\* `<n>` runtime error records and `<m>` failing requests/);
  assert.match(agent, /\*\*Unique failures:\*\*/);
  assert.match(agent, /\*\*Repeats:\*\*/);
  assert.match(agent, /the verdict is `logs unavailable`/);
  assert.match(agent, /Never write `clean`, and never infer anything about the deployment, when you did not read logs/);
  assert.match(agent, /Read-only: only `vercel logs`, `vercel inspect` and `vercel list`/);
  assert.match(read("docs/claude-code.md"), /\| `prod-logs-check` \| `haiku` \|/);
  assert.match(read("docs/claude-code.md"), /Only `prod-logs-check` uses `haiku`, on purpose/);
});

test("AC-KIT-014: workflow.md has the extended cycle and places every new skill and /deploy", () => {
  const doc = read("docs/workflow.md");
  assert.match(doc, /idea → issue → plan → build → review → deploy →\nspec sync/);
  for (const name of ["debugging", "doubt-driven", "source-driven"]) assert.match(doc, new RegExp(`\\| \`${name}\` \\|`));
  assert.match(doc, /\| You have an idea but no issue yet \| `\/interview-me` \|/);
  assert.match(doc, /\| A merged commit should go live \| `\/deploy` \|/);
  assert.match(doc, /### 5\. Deploy/);
  assert.match(doc, /Steps 1 and 5 below cover the new ends of it\./);
  assert.doesNotMatch(doc, /### 7\./, "the cycle has six steps; the intro must not point past them");
  assert.doesNotMatch(read(".claude/skills/vercel/SKILL.md"), /vercel logs --follow\n/, "the removed --follow flag is not recommended");
  const cursor = read(".cursor/rules/10-workflow.mdc");
  assert.match(cursor, /- `\/interview-me`: turn an idea into a GitHub Issue/);
  assert.match(cursor, /- `\/deploy`: preview, production only after a confirmation naming the commit/);
});

test("AC-KIT-034: the supabase skill lists real commands and marks the destructive one", () => {
  const skill = read(".claude/skills/supabase/SKILL.md");
  assert.doesNotMatch(skill, /supabase db connect/);
  assert.match(skill, /# Apply pending migrations to the local DB[^\n]*\nsupabase migration up\n/);
  assert.match(skill, /# Destructive:[^\n]*deletes its data\nsupabase db reset\n/);
  assert.match(skill, /only after the user confirms \(R9\.7\)\nsupabase db push\n/);
});

test("AC-KIT-034: the supabase skill says how CLI 2 and CLI 3 choose the database", () => {
  const skill = read(".claude/skills/supabase/SKILL.md");
  assert.match(skill, /In CLI 3 every command is local by default: `--remote`/);
  assert.match(skill, /supabase db query --remote --read-only/);
});

// Trimmed pieces (issue #25). The names are built here so this file does not trip its own check.
const REMOVED = [...["pm", "validation", "review", "design-to-code"].map((n) => `${n}-agent`), `browser-${"automation"}`, "skills/github", "`github` skill", "20-design", "check-task", ...["fast", "task", "full"].map((n) => `check:${n}`)];

test("AC-KIT-040, AC-KIT-041, AC-KIT-045: nothing refers to a removed agent, skill or check tier", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" }).split("\n");
  const texts = files.filter((f) => /\.(md|mdc|mjs|json|yml)$/.test(f) && !/\.test\.mjs$/.test(f));
  assert.ok(texts.length > 40, "the file list is not empty");
  const found = texts.flatMap((f) => {
    let text = "";
    try {
      text = read(f);
    } catch (error) {
      if (error.code !== "ENOENT") throw error; // deleted but not staged yet
    }
    return REMOVED.filter((name) => text.includes(name)).map((name) => `${f}: ${name}`);
  });
  assert.deepEqual(found, []);
  const plugin = JSON.parse(read(".claude-plugin/plugin.json"));
  assert.deepEqual(plugin.agents.map((a) => a.split("/").pop()), ["plan-agent.md", "build-agent.md", "spec-divergence-agent.md", "prod-logs-check.md"]);
});

test("AC-KIT-043: planning keeps what the PM role did", () => {
  const plan = read(".claude/agents/plan-agent.md");
  assert.match(plan, /each verifiable by running the app or a test, and ask about what is missing/);
  assert.match(plan, /\*\*Deferred\*\* and \*\*Out of scope\*\*: kept as two separate lists/);
  assert.match(plan, /Prior-decision clash.*stop and ask the user/);
  assert.match(read(".claude/skills/plan-issue/SKILL.md"), /Open questions: ask them before planning/);
  assert.match(read(".claude/skills/interview-me/SKILL.md"), /a contradiction with an earlier decision\) and ask about them/);
});

test("AC-KIT-044: test-rules keeps browser tests away from production", () => {
  assert.match(read(".claude/skills/test-rules/SKILL.md"), /Browser tests never run against production/);
});

test("README.md counts the agents and skills that exist, and every command in its table is a skill", () => {
  const readme = read("README.md");
  const list = (path) => readdirSync(new URL(`../.claude/${path}`, import.meta.url)).filter((name) => !name.startsWith("."));
  const skills = list("skills");
  assert.match(readme, new RegExp(`There are ${list("agents").length} agents and ${skills.length} skills in total`));
  const commands = [...section(readme, "## Commands").matchAll(/\| `\/([\w-]+)/g)].map((m) => m[1]);
  assert.equal(commands.length, 7);
  assert.deepEqual(commands.filter((name) => !skills.includes(name)), []);
});

test("README.md says what no hook enforces, that MCP servers start on their own, and never mixes update and removal", () => {
  const readme = read("README.md");
  assert.match(readme, /No hook stops a merge, a push or a production deploy/);
  assert.match(section(readme, "## What it adds to Claude Code"), /starts all\s+three when the plugin is enabled.*`\/mcp`/s);
  const blocks = readme.match(/```bash\n[\s\S]*?```/g);
  assert.equal(blocks.filter((b) => b.includes("plugin uninstall")).length, 1);
  for (const block of blocks) assert.ok(!/plugin update/.test(block) || !/plugin (disable|uninstall)/.test(block), block);
});
