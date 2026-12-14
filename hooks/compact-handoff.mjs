#!/usr/bin/env node
// PreCompact hook: its stdout steers the compaction summary, so the session
// can rewrite .agent/handoff.md right after it (hooks/handoff.mjs). Never blocks.
import { compactInstructions } from "./handoff.mjs";

let data = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) data += chunk;

let cwd = process.cwd();
try {
  cwd = JSON.parse(data).cwd || cwd;
} catch {
  // No event on stdin: the current directory will do.
}

process.stdout.write(compactInstructions(cwd));
