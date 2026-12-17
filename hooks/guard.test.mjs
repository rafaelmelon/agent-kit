import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { allowedPaths, findings, formatFindings, lineAllowance, parseAddedLines } from "./guard.mjs";

const HOOK = fileURLToPath(new URL("./git-hook.mjs", import.meta.url));
const CLI = fileURLToPath(new URL("../scripts/guard.mjs", import.meta.url));

// Pattern literals live only here, so the repo passes its own guard.
const TS_IGNORE = "// @ts-ignore"; // guard-allow: pattern definition
const TS_EXPECT = "// @ts-expect-error"; // guard-allow: pattern definition
const TS_NOCHECK = "// @ts-nocheck"; // guard-allow: pattern definition
const ESLINT_OFF = "/* eslint-disable */"; // guard-allow: pattern definition
const IT_SKIP = "it.skip('adds', () => {});"; // guard-allow: pattern definition
const TEST_ONLY = "test.only('adds', () => {});"; // guard-allow: pattern definition
const DESCRIBE_SKIP_EACH = "describe.skip.each([1])('adds', () => {});"; // guard-allow: pattern definition
const XIT = "xit('adds', () => {});"; // guard-allow: pattern definition
const XDESCRIBE = "xdescribe('math', () => {});"; // guard-allow: pattern definition
const XTEST = "xtest('adds', () => {});"; // guard-allow: pattern definition

const VALID_REASON = "guard-allow: upstream types are wrong, see #12";
const added = (...texts) => texts.map((text, i) => ({ line: i + 1, text }));
const modified = (path, texts, extra = {}) => ({ path, oldPath: path, status: "M", added: added(...texts), before: "", after: texts.join("\n"), ...extra });

test("each type and lint suppression is a finding with file, line and pattern", () => {
  for (const literal of [TS_IGNORE, TS_EXPECT, TS_NOCHECK, ESLINT_OFF]) {
    const [finding, ...rest] = findings([modified("src/a.ts", ["const a = 1;", literal])]);
    assert.equal(rest.length, 0, literal);
    assert.deepEqual([finding.file, finding.line, finding.pattern], ["src/a.ts", 2, "type-or-lint-suppression"], literal);
  }
});

test("each skipped or focused test is a finding", () => {
  for (const literal of [IT_SKIP, TEST_ONLY, DESCRIBE_SKIP_EACH, XIT, XDESCRIBE, XTEST]) {
    const [finding] = findings([modified("src/math.test.ts", [literal])]);
    assert.deepEqual([finding?.file, finding?.line, finding?.pattern], ["src/math.test.ts", 1, "skipped-or-focused-test"], literal);
  }
  assert.equal(findings([modified("tests/math.js", [XIT])]).length, 1);
});

test("patterns outside the files they apply to pass", () => {
  assert.deepEqual(findings([modified("docs/guide.md", [TS_IGNORE, IT_SKIP])]), []);
  assert.deepEqual(findings([modified("src/queue.ts", ["queue.skip(2);", XIT])]), []); // guard-allow: pattern definition
  assert.deepEqual(findings([modified("src/a.py", [TS_IGNORE])]), []);
});

test("a reason of at least 10 characters on the line clears it, a thin one does not", () => {
  assert.deepEqual(findings([modified("src/a.ts", [`${TS_IGNORE} ${VALID_REASON}`])]), []);
  assert.deepEqual(findings([modified("src/a.test.ts", [`${IT_SKIP} // ${VALID_REASON}`])]), []);
  const [thin] = findings([modified("src/a.ts", [`${TS_IGNORE} guard-allow: x`])]);
  assert.equal(thin.pattern, "type-or-lint-suppression");
  assert.match(thin.hint, /at least 10 characters/);
  assert.equal(lineAllowance("/* guard-allow: short */"), "short");
  assert.equal(lineAllowance("/* guard-allow: flaky upstream API */"), "ok");
  assert.equal(lineAllowance("plain line"), null);
});

test("a deleted test file is a finding unless the code it tests goes too, or a trailer excepts it", () => {
  const deleted = { path: "src/math.test.ts", oldPath: "src/math.test.ts", status: "D", added: [], before: "", after: "" };
  const subject = { ...deleted, path: "src/math.ts", oldPath: "src/math.ts" };
  const [finding] = findings([deleted]);
  assert.deepEqual([finding.file, finding.line, finding.pattern], ["src/math.test.ts", null, "deleted-test"]);
  assert.deepEqual(findings([deleted, subject]), []);
  assert.deepEqual(findings([deleted], { message: "chore: drop\n\nGuard-Allow: src/math.test.ts: covered by e2e/math.spec.ts now" }), []);
  assert.equal(findings([deleted], { message: "Guard-Allow: src/math.test.ts: ok" }).length, 1);
});

test("fewer assertions in a changed test is a finding", () => {
  const before = "test('a', () => {\n  expect(a).toBe(1);\n  expect(b).toBe(2);\n  assert.equal(c, 3);\n});";
  const after = "test('a', () => {\n  expect(a).toBe(1);\n});";
  const [finding] = findings([modified("src/a.test.ts", [], { before, after })]);
  assert.deepEqual([finding.file, finding.line, finding.pattern, finding.detail], ["src/a.test.ts", null, "fewer-assertions", "3 -> 1"]);
  assert.deepEqual(findings([modified("src/a.test.ts", [], { before: after, after: before })]), []);
  assert.deepEqual(findings([modified("src/a.test.ts", [], { before, after })], { message: "Guard-Allow: src/a.test.ts: merged into one table test" }), []);
});

test("a lowered or removed coverage threshold is a finding", () => {
  const config = (lines) => `export default {\n  test: {\n    coverage: { thresholds: { lines: ${lines}, branches: 80 } },\n  },\n};`;
  const lowered = modified("vitest.config.ts", [], { before: config(90), after: config(70) });
  lowered.added = [{ line: 3, text: config(70).split("\n")[2] }];
  const [finding] = findings([lowered]);
  assert.deepEqual([finding.file, finding.line, finding.pattern, finding.detail], ["vitest.config.ts", 3, "lowered-coverage-threshold", "lines 90 -> 70"]);
  assert.deepEqual(findings([modified("vitest.config.ts", [], { before: config(70), after: config(90) })]), []);
  const allowed = config(70).replace("80 } }", `80 } }, // ${VALID_REASON}`);
  assert.deepEqual(findings([modified("vitest.config.ts", [], { before: config(90), after: allowed })]), []);
  const jest = (n) => `{\n  "jest": { "coverageThreshold": { "global": { "statements": ${n} } } }\n}`;
  assert.equal(findings([modified("package.json", [], { before: jest(80), after: "{}" })])[0].detail, "statements 80 removed");
  const codecov = (n) => `coverage:\n  status:\n    project:\n      default:\n        target: ${n}%\n`;
  assert.equal(findings([modified("codecov.yml", [], { before: codecov(80), after: codecov(60) })])[0].line, 5);
});

test("an ESLint rule turned down from error is a finding", () => {
  const config = (level) => `export default [{\n  rules: {\n    "no-console": "error",\n    "@typescript-eslint/no-explicit-any": ["${level}"],\n  },\n}];`;
  const [finding] = findings([modified("eslint.config.js", [], { before: config("error"), after: config("warn") })]);
  assert.deepEqual([finding.file, finding.line, finding.pattern], ["eslint.config.js", 4, "weakened-lint-rule"]);
  assert.equal(findings([modified(".eslintrc.json", [], { before: config("error"), after: config("off") })]).length, 1);
  assert.deepEqual(findings([modified("eslint.config.js", [], { before: config("warn"), after: config("error") })]), []);
});

test("diff parsing numbers added lines as in the new file", () => {
  const patch = [
    "diff --git a/src/a.ts b/src/a.ts",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -3,0 +4,2 @@ fn",
    `+${TS_IGNORE}`,
    "+const b = 2;",
    "diff --git a/old.ts b/old.ts",
    "--- a/old.ts",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-gone",
  ].join("\n");
  const files = parseAddedLines(patch);
  assert.deepEqual(files.get("src/a.ts"), [{ line: 4, text: TS_IGNORE }, { line: 5, text: "const b = 2;" }]);
  assert.equal(files.has("old.ts"), false);
  assert.deepEqual([...allowedPaths("x\n\nGuard-Allow: a/b.ts: replaced by c.test.ts")], ["a/b.ts"]);
  assert.match(formatFindings(findings([modified("src/a.ts", [TS_IGNORE])])), /^src\/a\.ts:1 \[type-or-lint-suppression\] Fix/);
});

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

function fixtureRepo(t) {
  const dir = mkdtempSync(join(tmpdir(), "guard-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: GIT_ENV, encoding: "utf8" });
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  git("init", "-q", "-b", "main");
  write("src/math.ts", "export const add = (a, b) => a + b;\n");
  write("src/math.test.ts", "import assert from 'node:assert';\nassert.equal(add(1, 1), 2);\nassert.equal(add(2, 2), 4);\n");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  const hook = (command, env = {}) =>
    execFileSync("node", [HOOK], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: dir }), env: { ...GIT_ENV, ...env }, encoding: "utf8" });
  return { dir, git, write, hook };
}

const reasonOf = (out) => JSON.parse(out).hookSpecificOutput.permissionDecisionReason;

test("the hook denies a commit of a staged suppression, naming file, line and pattern", (t) => {
  const { git, write, hook } = fixtureRepo(t);
  write("src/math.ts", `${TS_IGNORE}\nexport const add = (a, b) => a + b;\n`);
  assert.equal(hook("git commit -m x"), "", "nothing staged yet");
  git("add", "src/math.ts");
  const out = JSON.parse(hook("git commit -m x"));
  assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /src\/math\.ts:1 \[type-or-lint-suppression\]/);
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /R8\.10/);
  assert.equal(hook("git status"), "");
});

test("the hook reads the working tree for add-and-commit, -a and untracked files", (t) => {
  const { write, hook } = fixtureRepo(t);
  write("src/new.test.ts", `${TEST_ONLY}\n`);
  assert.match(reasonOf(hook("git add -A && git commit -m x")), /src\/new\.test\.ts:1 \[skipped-or-focused-test\]/);
  write("src/math.ts", `${ESLINT_OFF}\n`);
  assert.match(reasonOf(hook("git commit -am x")), /src\/math\.ts:1 \[type-or-lint-suppression\]/);
});

test("a reason on the line, or AGENT_KIT_GUARD=off, lets the commit through", (t) => {
  const { git, write, hook } = fixtureRepo(t);
  write("src/math.ts", `${TS_IGNORE} ${VALID_REASON}\n`);
  git("add", "-A");
  assert.equal(hook("git commit -m x"), "");
  write("src/math.ts", `${TS_IGNORE}\n`);
  git("add", "-A");
  assert.notEqual(hook("git commit -m x"), "");
  assert.equal(hook("git commit -m x", { AGENT_KIT_GUARD: "off" }), "");
});

test("a deleted test needs a trailer in -m, and the hook says so when it cannot read the message", (t) => {
  const { git, hook } = fixtureRepo(t);
  git("rm", "-q", "src/math.test.ts");
  assert.match(reasonOf(hook("git commit -m 'chore: drop'")), /src\/math\.test\.ts \[deleted-test\]/);
  assert.match(reasonOf(hook("git commit -F msg.txt")), /cannot read this commit's message/);
  const message = "chore: drop\n\nGuard-Allow: src/math.test.ts: replaced by the e2e suite";
  assert.equal(hook(`git commit -m "${message}"`), "");
});

test("the CI script judges a branch range and exits 1 with findings", (t) => {
  const { git, write, dir } = fixtureRepo(t);
  git("switch", "-q", "-c", "feature");
  write("src/math.test.ts", "import assert from 'node:assert';\nassert.equal(add(1, 1), 2);\n");
  git("commit", "-q", "-am", "test: trim");
  const red = spawnSync("node", [CLI, "--base", "main", "--cwd", dir], { env: GIT_ENV, encoding: "utf8" });
  assert.equal(red.status, 1);
  assert.match(red.stderr, /src\/math\.test\.ts \[fewer-assertions\] 2 -> 1/);
  git("commit", "-q", "--allow-empty", "-m", "chore: note\n\nGuard-Allow: src/math.test.ts: duplicate check removed");
  const green = spawnSync("node", [CLI, "--base", "main", "--cwd", dir], { env: GIT_ENV, encoding: "utf8" });
  assert.equal(green.status, 0, green.stderr);
});

test("the hook judges only what the commit records, not stray files", (t) => {
  const { git, write, hook } = fixtureRepo(t);
  write("src/wip.test.ts", `${TEST_ONLY}\n`);
  write("src/math.ts", "export const add = (a, b) => a + b + 0;\n");
  assert.equal(hook("git add src/math.ts && git commit -m x"), "");
  assert.equal(hook("git commit -am x"), "");
  write("src/other.ts", `${TS_IGNORE}\n`);
  git("add", "src/other.ts");
  assert.equal(hook("git commit -m x src/math.ts"), "");
  assert.match(reasonOf(hook("git commit -m x")), /src\/other\.ts:1 \[type-or-lint-suppression\]/);
  write("src/math.ts", `${TS_IGNORE}\n`);
  assert.match(reasonOf(hook("git add src/math.ts && git commit -m x src/math.ts")), /src\/math\.ts:1/);
  assert.equal(git("status", "--porcelain", "src/math.ts").trim(), "M src/math.ts");
});

test("staging and committing in one command reads the staged test, not an empty one", (t) => {
  const { write, hook } = fixtureRepo(t);
  write("src/math.test.ts", "import assert from 'node:assert';\nassert.equal(add(1, 1), 2);\nassert.equal(add(2, 2), 4);\nassert.equal(add(3, 3), 6);\n");
  assert.equal(hook("git add src/math.test.ts && git commit -m more"), "");
  assert.equal(hook("git add -A && git commit -m more"), "");
  write("src/math.test.ts", "import assert from 'node:assert';\nassert.equal(add(1, 1), 2);\n");
  assert.match(reasonOf(hook("git add -A && git commit -m fewer")), /src\/math\.test\.ts \[fewer-assertions\] 2 -> 1/);
});

test("a trailer excepts a lowered threshold in JSON, which cannot hold guard-allow", (t) => {
  const { git, write, hook } = fixtureRepo(t);
  write("package.json", '{\n  "jest": { "coverageThreshold": { "global": {\n    "lines": 90\n  } } }\n}\n');
  git("add", "package.json");
  git("commit", "-q", "-m", "coverage");
  write("package.json", '{\n  "jest": { "coverageThreshold": { "global": {\n    "lines": 80\n  } } }\n}\n');
  git("add", "package.json");
  const denied = reasonOf(hook("git commit -m lower"));
  assert.match(denied, /package\.json:3 \[lowered-coverage-threshold\]/);
  assert.match(denied, /JSON cannot hold comments/);
  assert.equal(hook('git commit -m lower -m "Guard-Allow: package.json: migration needs a lower bar for a week"'), "");
  write("src/math.ts", `${TS_IGNORE}\n`);
  git("add", "src/math.ts");
  assert.match(reasonOf(hook('git commit -m x -m "Guard-Allow: src/math.ts: a trailer is not enough here"')), /src\/math\.ts:1/);
});

test("AC-KIT-027: a file moved and changed in one command line is judged under its new path", (t) => {
  const { git, write, hook } = fixtureRepo(t);
  assert.equal(hook("git mv src/math.ts src/sum.ts && git commit -m move"), "");
  write("src/math.ts", `${TS_IGNORE}\nexport const add = (a, b) => a + b;\n`);
  assert.match(reasonOf(hook("git mv src/math.ts src/sum.ts && git add src/sum.ts && git commit -m move")), /src\/sum\.ts:1 \[type-or-lint-suppression\]/);
  assert.match(reasonOf(hook("git mv src/math.ts src/sum.ts && git add src/ && git commit -m move")), /src\/sum\.ts:1 \[type-or-lint-suppression\]/);
  write("lib/.keep", "");
  assert.match(reasonOf(hook("git mv src/math.ts lib && git add -A && git commit -m move")), /lib\/math\.ts:1/);
  assert.equal(git("status", "--porcelain", "src").trim(), "M src/math.ts", "the real index and tree are untouched");
});
