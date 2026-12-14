import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { relativeLinks } from "./lib/checks.mjs";

const VALIDATE = fileURLToPath(new URL("./validate.mjs", import.meta.url));
const REPO = fileURLToPath(new URL("..", import.meta.url));

const created = [];
after(() => created.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const AGENT = "---\nname: a-agent\ndescription: Does a.\nmodel: inherit\n---\n# A\n";
const SKILL = "---\nname: s\ndescription: Does s.\n---\n# S\n";

/** A minimal valid tree; `files` overrides or adds paths (null deletes). */
function tree(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "validate-"));
  created.push(dir);
  const all = {
    ".claude-plugin/plugin.json": JSON.stringify({ agents: ["./.claude/agents/a-agent.md"] }),
    ".claude/agents/a-agent.md": AGENT,
    ".claude/skills/s/SKILL.md": SKILL,
    "README.md": "# R\n\nSee [the spec](SPEC.md).\n",
    "SPEC.md": "# Spec\n",
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    if (text === null) continue;
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

function validate(root) {
  const run = spawnSync(process.execPath, [VALIDATE, "--root", root], { encoding: "utf8" });
  return { code: run.status, out: run.stdout + run.stderr };
}

test("a clean tree passes", () => {
  const { code, out } = validate(tree());
  assert.equal(code, 0, out);
});

test("this repository passes its own checks", () => {
  const { code, out } = validate(REPO);
  assert.equal(code, 0, out);
});

const CASES = [
  ["an agent missing from plugin.json", { ".claude/agents/b-agent.md": AGENT.replace("a-agent", "b-agent") }, ".claude/agents/b-agent.md: [R7.7] is not listed in .claude-plugin/plugin.json"],
  ["a listed agent that does not exist", { ".claude-plugin/plugin.json": JSON.stringify({ agents: ["./.claude/agents/a-agent.md", "./.claude/agents/gone.md"] }) }, "[R7.7] lists .claude/agents/gone.md, which does not exist"],
  ["a skill without a description", { ".claude/skills/s/SKILL.md": "---\nname: s\n---\n# S\n" }, ".claude/skills/s/SKILL.md: [R7.7] has no `description`"],
  ["an agent without frontmatter", { ".claude/agents/a-agent.md": "# A\n" }, ".claude/agents/a-agent.md: [R7.7] has no `name`"],
  ["an agent without a model", { ".claude/agents/a-agent.md": AGENT.replace("model: inherit\n", "") }, "[R7.7] has no `model:`"],
  ["an agent pinned to a model ID", { ".claude/agents/a-agent.md": AGENT.replace("inherit", "claude-opus-5-5") }, "[R7.7] pins `model: claude-opus-5-5`"],
  ["a source file over 300 lines", { "scripts/big.mjs": "x;\n".repeat(301) }, "scripts/big.mjs: [R1.1] has 301 lines (max 300)"],
  ["a Cursor command copy", { ".cursor/commands/plan-issue.md": "# /plan-issue\n" }, ".cursor/commands/plan-issue.md: [R7.3] is a command copy"],
  ["a Claude command copy", { ".claude/commands/plan-issue.md": "# /plan-issue\n" }, ".claude/commands/plan-issue.md: [R7.3] is a command copy"],
  ["a context file over budget", { "SPEC.md": "# Spec\n" + "x".repeat(12000) }, "SPEC.md: [R1.6] is 12007 bytes (budget 12000)"],
  ["a SKILL.md over budget", { ".claude/skills/s/SKILL.md": SKILL + "x".repeat(8000) }, ".claude/skills/s/SKILL.md: [R1.6]"],
  ["a broken relative link", { "README.md": "# R\n\nSee [docs](docs/missing.md#top).\n" }, "README.md: [R10.3] links to docs/missing.md, which does not exist"],
];

for (const [name, files, expected] of CASES) {
  test(`fails on ${name}, with file, rule and a fix hint`, () => {
    const { code, out } = validate(tree(files));
    assert.equal(code, 1, out);
    assert.ok(out.includes(expected), `expected "${expected}" in:\n${out}`);
    assert.match(out, /\. Fix: \S/);
  });
}

test("Markdown files are exempt from the line limit", () => {
  const { code, out } = validate(tree({ "docs/long.md": "line\n".repeat(400) }));
  assert.equal(code, 0, out);
});

test("links in code, external links and anchors are not checked", () => {
  const markdown = [
    "[web](https://example.com) [anchor](#x) [mail](mailto:a@b.c)",
    "`[span](nope.md)`",
    "```md",
    "[fenced](nope.md)",
    "```",
    "[real](docs/a.md) [dir](../hooks/) [titled](b.md \"Title\")",
  ].join("\n");
  assert.deepEqual(relativeLinks(markdown), ["docs/a.md", "../hooks/", "b.md"]);
});
