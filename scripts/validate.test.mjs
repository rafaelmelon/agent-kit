import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { relativeLinks, yamlProblem } from "./lib/checks.mjs";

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
  ["an unquoted colon in a description", { ".claude/skills/s/SKILL.md": SKILL.replace("Does s.", "Does s: well.") }, ".claude/skills/s/SKILL.md: [R7.7] `description` has an unquoted `: `"],
  ["an unquoted colon in a Cursor rule", { ".cursor/rules/a.mdc": "---\ndescription: Rule: always.\n---\n" }, ".cursor/rules/a.mdc: [R7.7] `description` has an unquoted `: `"],
  ["a quote that does not close", { ".claude/skills/s/SKILL.md": SKILL.replace("Does s.", '"Does s.') }, "[R7.7] `description` opens a quote that does not close at its end"],
  ["a source file over 300 lines", { "scripts/big.mjs": "x;\n".repeat(301) }, "scripts/big.mjs: [R1.1] has 301 lines (max 300)"],
  ["a Cursor command copy", { ".cursor/commands/plan-issue.md": "# /plan-issue\n" }, ".cursor/commands/plan-issue.md: [R7.3] is a command copy"],
  ["a Claude command copy", { ".claude/commands/plan-issue.md": "# /plan-issue\n" }, ".claude/commands/plan-issue.md: [R7.3] is a command copy"],
  ["a context file over budget", { "SPEC.md": "# Spec\n" + "x".repeat(12000) }, "SPEC.md: [R1.6] is 12007 bytes (budget 12000)"],
  ["a SKILL.md over budget", { ".claude/skills/s/SKILL.md": SKILL + "x".repeat(8000) }, ".claude/skills/s/SKILL.md: [R1.6]"],
  ["a link outside the repository", { "README.md": "# R\n\nSee [x](../outside.md).\n" }, "README.md: [R10.3] links to ../outside.md, which is outside the repository"],
  ["a link with a stray %, without crashing", { "README.md": "# R\n\nSee [100%](100%.md).\n" }, "README.md: [R10.3] links to 100%.md, which is not in the repository"],
  ["a broken relative link", { "README.md": "# R\n\nSee [docs](docs/missing.md#top).\n" }, "README.md: [R10.3] links to docs/missing.md, which is not in the repository"],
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

test("indented fences, longer fences and double-backtick spans are code, not links", () => {
  const markdown = [
    "1. Step",
    "",
    "   ```bash",
    "   echo [indented](nope.md)",
    "   ```",
    "",
    "````md",
    "```",
    "[nested](nope.md)",
    "```",
    "````",
    "`` [span](nope.md) `y` ``",
    "[after](kept.md)",
  ].join("\n");
  assert.deepEqual(relativeLinks(markdown), ["kept.md"]);
});

test("link targets keep balanced parentheses and accept root-relative paths", () => {
  assert.deepEqual(relativeLinks("[x](a_(b).md) [y](/SPEC.md)"), ["a_(b).md", "/SPEC.md"]);
  const { code, out } = validate(tree({ "docs/a.md": "# A\n\n[spec](/SPEC.md) [up](../README.md) [dir](../.claude/skills/)\n" }));
  assert.equal(code, 0, out);
});

test("--root without a value prints usage instead of crashing", () => {
  const run = spawnSync(process.execPath, [VALIDATE, "--root"], { encoding: "utf8" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^usage: /);
});

test("AC-KIT-035: values that YAML reads as written are accepted", () => {
  for (const value of ["Plain text.", '"Quoted: with a colon"', "'Single: it''s too'", '"An \\"escaped\\" quote"', '["Read", "Bash"]', "-x", "[feature-slug]", "[Read, Bash]", "<pr-number> [owner/repo]", "true", "See https://example.com/a"]) {
    assert.equal(yamlProblem(value), null, value);
  }
});

test("AC-KIT-039: escapes YAML defines pass inside double quotes, and any other backslash is reported", () => {
  for (const value of ['"line\\nbreak"', '"tab\\t"', '"\\u00e9 \\x41 \\U0001F600"', "'matches \\d digits'", '"a \\\\d b"', '"a \\/ b \\" c"', '"nul \\0 bell \\a"', 'matches \\d digits']) {
    assert.equal(yamlProblem(value), null, value);
  }
  for (const value of ['"matches \\d digits"', '"a \\\\\\d b"', '"\\s+"', '"path\\x4"', '"\\u12"', '"bad \\q"']) {
    assert.match(yamlProblem(value), /escape/, value);
  }
});

test("AC-KIT-039: validate fails on an invalid escape in a double-quoted frontmatter value, and accepts it in single quotes", () => {
  const bad = validate(tree({ ".claude/skills/s/SKILL.md": SKILL.replace("Does s.", String.raw`"Does \d digits."`) }));
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /\[R7\.7\] `description` has an escape that YAML does not define inside double quotes/);
  assert.match(bad.out, /Fix: put the value in single quotes, or double each backslash/);
  const good = validate(tree({ ".claude/skills/s/SKILL.md": SKILL.replace("Does s.", String.raw`'Does \d digits.'`) }));
  assert.equal(good.code, 0, good.out);
});

test("AC-KIT-035: values that YAML rejects or cuts are reported", () => {
  for (const value of ['"Say "hi" now"', "'it's'", '"ends in a backslash\\"', "[a] [b]", "[|]", "[a", "{a} b", "- foo", "? foo", "a: b", "a #b", "#b", "@a", "`a`"]) {
    assert.ok(yamlProblem(value), value);
  }
});
