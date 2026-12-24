#!/usr/bin/env node
import { denial } from "./env-guard.mjs";

const BASE = "Blocked by agent-kit: .env files hold secrets and are off limits (SPEC.md R1.2, R6.1). ";
const REASONS = {
  file:
    "Reference variables by name ($VAR) and read .env.example for the list. " +
    "To read a JSON field named env with jq, write .[\"env\"] instead of .env.",
  wildcard: "This wildcard can match one. Name the files you want instead.",
  grep:
    "This recursive grep would print the lines of one in that folder. " +
    "Use `git grep`, search a narrower folder, or add --exclude='.env*'.",
};

async function readStdin() {
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

async function main() {
  let event;
  try {
    event = JSON.parse(await readStdin());
  } catch {
    return;
  }
  const why = denial(event);
  if (!why) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: BASE + REASONS[why],
      },
    }),
  );
}

await main();
