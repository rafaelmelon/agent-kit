#!/usr/bin/env node
// PreToolUse hook on Bash (SPEC.md R9.7): asks the user before a Supabase CLI
// call that can write to a remote database (hooks/remote-db.mjs).
import { remoteWrite } from "./remote-db.mjs";

let data = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) data += chunk;

let command;
try {
  command = JSON.parse(data).tool_input?.command;
} catch {
  // Not an event: nothing to judge.
}

const found = typeof command === "string" ? remoteWrite(command) : null;
if (found) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "ask",
        permissionDecisionReason: `agent-kit: \`${found}\` can write to a remote database, which needs your confirmation (SPEC.md R9.7).`,
      },
    }),
  );
}
