import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AFTER_COMPACT, compactInstructions, ensureExcluded, handoffContext, HOOK_LIMIT, MAX_LINES, sessionContext } from "./handoff.mjs";

const HOOK = fileURLToPath(new URL("./load-handoff.mjs", import.meta.url));

const created = [];
after(() => created.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "handoff-"));
  created.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  return dir;
}

function withHandoff(dir, text) {
  mkdirSync(join(dir, ".agent"), { recursive: true });
  writeFileSync(join(dir, ".agent", "handoff.md"), text);
}

test("keeps .agent/ out of git once, locally", () => {
  const dir = repo();
  assert.equal(ensureExcluded(dir), "added");
  assert.equal(ensureExcluded(dir), "already");
  withHandoff(dir, "# Handoff\n");
  assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" }), "");
  assert.match(readFileSync(join(dir, ".git", "info", "exclude"), "utf8"), /^\.agent\/$/m);
});

test("leaves a folder that is not a repository alone", () => {
  assert.equal(ensureExcluded(mkdtempSync(join(tmpdir(), "plain-"))), "not-a-repo");
});

test("hands over the handoff, and says so when there is none", () => {
  const dir = repo();
  assert.match(handoffContext(dir), /No \.agent\/handoff\.md in this project yet/);
  withHandoff(dir, "# Handoff\n\n## Next\n\n1. Review the folder tree\n");
  const context = handoffContext(dir);
  assert.match(context, /SPEC R11/);
  assert.match(context, /1\. Review the folder tree/);
  assert.doesNotMatch(context, /rewrite it down/);
});

test("asks for a trim when it has grown into a log", () => {
  const dir = repo();
  withHandoff(dir, Array.from({ length: MAX_LINES + 5 }, (_, i) => `line ${i}`).join("\n"));
  assert.match(handoffContext(dir), /over 120: rewrite it down to the current state/);
});

test("the hook answers as a SessionStart hook", () => {
  const dir = repo();
  withHandoff(dir, "# Handoff\n\n## State\n\nAll green.\n");
  const out = JSON.parse(execFileSync("node", [HOOK], { input: JSON.stringify({ cwd: dir }), encoding: "utf8" }));
  assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(out.hookSpecificOutput.additionalContext, /All green\./);
});

const COMPACT_HOOK = fileURLToPath(new URL("./compact-handoff.mjs", import.meta.url));
const sessionStart = (event) =>
  JSON.parse(execFileSync("node", [HOOK], { input: JSON.stringify(event), encoding: "utf8" })).hookSpecificOutput.additionalContext;
const preCompact = (event) => execFileSync("node", [COMPACT_HOOK], { input: JSON.stringify(event), encoding: "utf8" });

test("before compaction, the summary is told to keep what the handoff needs", () => {
  const dir = repo();
  withHandoff(dir, "# Handoff\n");
  for (const trigger of ["manual", "auto"]) {
    const out = preCompact({ hook_event_name: "PreCompact", cwd: dir, trigger, custom_instructions: null });
    assert.equal(out, compactInstructions(dir));
    assert.match(out, /every decision/);
    assert.match(out, /pull request/);
    assert.match(out, /FIRST ACTION: rewrite \.agent\/handoff\.md/);
    assert.ok(out.length < 10000);
  }
});

test("before compaction without a handoff, the hook prints nothing", () => {
  const dir = repo();
  for (const trigger of ["manual", "auto"]) {
    assert.equal(preCompact({ hook_event_name: "PreCompact", cwd: dir, trigger, custom_instructions: null }), "");
  }
});

test("after compaction, bringing the handoff up to date comes first", () => {
  const dir = repo();
  withHandoff(dir, "# Handoff\n\n## State\n\nAll green.\n");
  const context = sessionStart({ cwd: dir, source: "compact" });
  assert.equal(context.split("\n")[0], AFTER_COMPACT);
  assert.match(context, /All green\./);
  assert.equal(sessionContext(dir, "compact"), `${AFTER_COMPACT}\n\n${handoffContext(dir)}`);
});

test("startup and resume output stay exactly as before, and compaction without a handoff adds nothing", () => {
  const dir = repo();
  withHandoff(dir, "# Handoff\n\n## Next\n\n1. Ship\n");
  for (const source of ["startup", "resume", undefined]) {
    assert.equal(sessionStart({ cwd: dir, source }), handoffContext(dir), String(source));
  }
  assert.match(sessionStart({ cwd: dir, source: "startup" }), /^Handoff from earlier sessions/);
  const bare = repo();
  assert.equal(sessionStart({ cwd: bare, source: "compact" }), handoffContext(bare));
  assert.doesNotMatch(sessionStart({ cwd: bare, source: "compact" }), /just compacted/);
});

const CLAUDE_CODE_CAP = 10000;
const longHandoff = (extra = "") =>
  `# Handoff\n\n## State\n\n${"- one very long line ".repeat(3000)}\n\n## Next\n\n1. Ship the fix${extra}\n\n## Decisions\n\n- none\n\n## Resume\n\nOpen docs/SPEC.md\n`;

test("AC-KIT-028: a handoff over the hook limit arrives as an order to read it, with Next and Resume", () => {
  const dir = repo();
  withHandoff(dir, longHandoff());
  for (const source of ["startup", "resume", "compact"]) {
    const context = sessionStart({ cwd: dir, source });
    assert.ok(context.length < CLAUDE_CODE_CAP, `${source}: ${context.length}`);
    assert.match(context, /[Rr]ead \.agent\/handoff\.md in full/);
    assert.match(context, /before any other work/);
    assert.match(context, /as a snapshot of at most 8000 characters/);
    assert.match(context, /1\. Ship the fix/);
    assert.match(context, /Open docs\/SPEC\.md/);
    assert.doesNotMatch(context, /one very long line/);
  }
  assert.match(sessionStart({ cwd: dir, source: "compact" }), /^This conversation was just compacted/);
  assert.match(sessionStart({ cwd: dir, source: "startup" }), /^The handoff from earlier sessions .* too long/);
});

test("AC-KIT-028: a long Next is cut and says so, and Resume still arrives", () => {
  const dir = repo();
  withHandoff(dir, longHandoff(" and more".repeat(4000)));
  const context = sessionStart({ cwd: dir, source: "compact" });
  assert.ok(context.length < CLAUDE_CODE_CAP, String(context.length));
  assert.match(context, /\[cut: read the file for the rest\]/);
  assert.match(context, /Open docs\/SPEC\.md/);
});

test("AC-KIT-028: a long handoff without Next or Resume still orders the read", () => {
  const dir = repo();
  withHandoff(dir, "x".repeat(60000));
  assert.match(handoffContext(dir), /Read \.agent\/handoff\.md in full/);
  assert.ok(handoffContext(dir).length < 1000);
});

test("AC-KIT-028: the limit is exact: whole up to it, shortened one character later", () => {
  const dir = repo();
  withHandoff(dir, "x");
  const frame = handoffContext(dir).length - 1;
  withHandoff(dir, "x".repeat(HOOK_LIMIT - frame));
  assert.equal(handoffContext(dir).length, HOOK_LIMIT);
  assert.match(handoffContext(dir), /^Handoff from earlier sessions/);
  withHandoff(dir, "x".repeat(HOOK_LIMIT - frame + 1));
  assert.match(handoffContext(dir), /too long to deliver/);
});

test("AC-KIT-028: after a compaction, a long handoff is read before it is updated, in one order", () => {
  const dir = repo();
  withHandoff(dir, `# Handoff\n\n${"x".repeat(HOOK_LIMIT)}\n`);
  const context = sessionContext(dir, "compact");
  assert.match(context, /^This conversation was just compacted\. .*First read \.agent\/handoff\.md in full, then bring it up to date from the summary above/);
  assert.doesNotMatch(context, /resume from it, then rewrite/);
  assert.ok(!context.includes(AFTER_COMPACT));
});
