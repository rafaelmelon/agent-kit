#!/usr/bin/env node
// SessionStart hook: hands the session its project's handoff (hooks/handoff.mjs).
import { ensureExcluded, sessionContext } from "./handoff.mjs";

let data = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) data += chunk;

let cwd = process.cwd();
let source;
try {
  const event = JSON.parse(data);
  cwd = event.cwd || cwd;
  source = event.source;
} catch {
  // No event on stdin: the current directory will do.
}

try {
  ensureExcluded(cwd);
} catch {
  // A read-only clone still gets its handoff read.
}

process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: sessionContext(cwd, source) },
  }),
);
