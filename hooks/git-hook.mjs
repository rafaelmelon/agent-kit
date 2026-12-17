#!/usr/bin/env node
// PreToolUse hook on Bash (SPEC.md R8.10): denies git calls that skip git
// hooks, and commits that lower the quality bar (hooks/guard.mjs).
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { bypassesHooks } from "./bypass.mjs";
import { commitOptions, gitCalls } from "./git-command.mjs";
import { collectChanges, repoTop, simulateIndex } from "./guard-diff.mjs";
import { findings, formatFindings } from "./guard.mjs";

const skipsHooks = (found) =>
  `Blocked by agent-kit: ${found}, which skips the repository's git hooks (SPEC.md R8.10). ` +
  "Run the command without it and fix what the hooks report. If a hook itself is broken, stop and tell the user.";

/** A git alias from the repository's or the user's config, or undefined. */
function aliasOf(name, cwd) {
  try {
    return execFileSync("git", ["config", "--get", `alias.${name}`], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

const INTERACTIVE = new Set(["-p", "--patch", "-i", "--interactive", "-e", "--edit"]);

/** The index-only git command that reproduces a staging call, or null when it cannot be replayed. */
function replay(call) {
  if ((call.sub === "add" || call.sub === "stage") && !call.args.some((a) => INTERACTIVE.has(a))) return ["add", ...call.args];
  if (call.sub === "rm") return ["rm", "--cached", "-q", "--ignore-unmatch", ...call.args.filter((a) => a !== "--cached")];
  return null;
}

/** `git mv <src> <dst>` as a rename on the copy, for one source; anything else is not replayed. */
function moveOf(call) {
  if (call.sub !== "mv") return null;
  const paths = call.args.filter((a) => !a.startsWith("-"));
  return paths.length === 2 ? { src: paths[0], dst: paths[1] } : null;
}

function guardReason(list, messageReadable) {
  const fileLevel = list.some((f) => f.line === null);
  const unreadable = fileLevel && !messageReadable
    ? "\n\nThe hook cannot read this commit's message (it comes from -F, -C or the editor). Pass it with -m so a Guard-Allow trailer can be read."
    : "";
  return (
    "Blocked by agent-kit guard (SPEC.md R8.10): this commit lowers the quality bar instead of fixing the code.\n\n" +
    `${formatFindings(list)}\n\n` +
    "Fix the code. For an exception the user wants, put `guard-allow: <reason>` (at least 10 characters) on the flagged line, " +
    "or, for a whole-file finding or a JSON file (JSON cannot hold comments: never add one), " +
    "add a `Guard-Allow: <path>: <reason>` trailer to the commit message." +
    unreadable
  );
}

function commitReason(command, cwd) {
  const calls = gitCalls(command, cwd);
  const index = calls.findIndex((c) => c.sub === "commit");
  if (index === -1) return null;
  const commit = calls[index];
  const options = commitOptions(commit.args);
  const dir = resolve(commit.cwd);
  const top = repoTop(dir);
  const steps = calls
    .slice(0, index)
    .filter((c) => repoTop(resolve(c.cwd)) === top)
    .map((c) => ({ cwd: resolve(c.cwd), args: replay(c), move: moveOf(c) }))
    .filter((s) => s.args || s.move);
  if (options.all) steps.push({ cwd: top, args: ["add", "-u"] });
  const only = options.pathspecs.length > 0 && !options.include;
  if (options.pathspecs.length) steps.push({ cwd: dir, args: ["add", "--", ...options.pathspecs] });
  const indexFile = steps.length ? simulateIndex({ cwd: dir, steps }) : undefined;
  const message = options.messages.join("\n\n");
  let list;
  try {
    const changes = collectChanges({ cwd: dir, amend: options.amend, indexFile, pathspecs: only ? options.pathspecs : [] });
    // File contents are read lazily from the temporary index, so judge them before it is removed.
    list = findings(changes, { message });
  } finally {
    if (indexFile) rmSync(dirname(indexFile), { recursive: true, force: true });
  }
  if (!list.length) return null;
  return guardReason(list, options.messages.length > 0 && !options.messageFile);
}

/** The reason to deny a Bash call, or null to let it through. */
function review(event, env = process.env) {
  const command = event?.tool_input?.command;
  if (event?.tool_name !== "Bash" || typeof command !== "string" || !/\bgit\b/.test(command)) return null;
  const cwd = event.cwd || process.cwd();
  const found = bypassesHooks(command, { aliasOf, cwd });
  if (found) return skipsHooks(found);
  if (String(env.AGENT_KIT_GUARD ?? "").toLowerCase() === "off") return null;
  try {
    return commitReason(command, cwd);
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
