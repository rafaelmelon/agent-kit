#!/usr/bin/env node
// PreToolUse hook on Bash (SPEC.md R8.10): denies git calls that skip git
// hooks, and commits that lower the quality bar (hooks/guard.mjs).
import { resolve } from "node:path";
import { bypassesHooks, commitOptions, gitCalls } from "./git-command.mjs";
import { collectChanges } from "./guard-diff.mjs";
import { findings, formatFindings } from "./guard.mjs";

const NO_VERIFY =
  "Blocked by agent-kit: --no-verify (or commit -n) skips the repository's git hooks (SPEC.md R8.10). " +
  "Run the command without it and fix what the hooks report. If a hook itself is broken, stop and tell the user.";

const STAGING = new Set(["add", "rm", "mv", "stage"]);

function guardReason(list, messageReadable) {
  const fileLevel = list.some((f) => f.line === null);
  const unreadable = fileLevel && !messageReadable
    ? "\n\nThe hook cannot read this commit's message (it comes from -F, -C or the editor). Pass it with -m so a Guard-Allow trailer can be read."
    : "";
  return (
    "Blocked by agent-kit guard (SPEC.md R8.10): this commit lowers the quality bar instead of fixing the code.\n\n" +
    `${formatFindings(list)}\n\n` +
    "Fix the code. For an exception the user wants, put `guard-allow: <reason>` (at least 10 characters) on the flagged line, " +
    "or, for a whole-file finding, add a `Guard-Allow: <path>: <reason>` trailer to the commit message." +
    unreadable
  );
}

function commitReason(command, cwd) {
  const calls = gitCalls(command, cwd);
  const index = calls.findIndex((c) => c.sub === "commit");
  if (index === -1) return null;
  const commit = calls[index];
  const options = commitOptions(commit.args);
  const stagedEarlier = calls.slice(0, index).some((c) => STAGING.has(c.sub));
  const mode = options.all || options.paths || stagedEarlier ? "worktree" : "staged";
  const changes = collectChanges({ cwd: resolve(commit.cwd), mode, amend: options.amend });
  const message = options.messages.join("\n\n");
  const list = findings(changes, { message });
  if (!list.length) return null;
  return guardReason(list, options.messages.length > 0 && !options.messageFile);
}

/** The reason to deny a Bash call, or null to let it through. */
function review(event, env = process.env) {
  const command = event?.tool_input?.command;
  if (event?.tool_name !== "Bash" || typeof command !== "string" || !/\bgit\b/.test(command)) return null;
  if (bypassesHooks(command)) return NO_VERIFY;
  if (String(env.AGENT_KIT_GUARD ?? "").toLowerCase() === "off") return null;
  try {
    return commitReason(command, event.cwd || process.cwd());
  } catch {
    return null;
  }
}

async function main() {
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  let event;
  try {
    event = JSON.parse(data);
  } catch {
    return;
  }
  const reason = review(event);
  if (!reason) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
    }),
  );
}

await main();
