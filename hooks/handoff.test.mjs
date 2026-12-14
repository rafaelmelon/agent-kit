import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AFTER_COMPACT, compactInstructions, ensureExcluded, handoffContext, MAX_LINES, sessionContext } from "./handoff.mjs";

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
