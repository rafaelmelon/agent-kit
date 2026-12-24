import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const config = JSON.parse(readFileSync(new URL("./hooks.json", import.meta.url), "utf8")).hooks;

function scripts(event, matcher) {
  return (config[event] ?? [])
    .filter((group) => matcher === undefined || (group.matcher ?? "").split("|").includes(matcher))
    .flatMap((group) => group.hooks.map((hook) => /hooks\/[\w-]+\.mjs/.exec(hook.command)?.[0]));
}

test("every hook script in hooks.json exists", () => {
  for (const groups of Object.values(config)) {
    for (const group of groups) {
      for (const hook of group.hooks) {
        assert.match(hook.command, /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/[\w-]+\.mjs"$/);
        const script = /hooks\/[\w-]+\.mjs/.exec(hook.command)[0];
        assert.ok(existsSync(`${ROOT}${script}`), script);
      }
    }
  }
});

test("the git hook runs before every Bash call", () => {
  assert.ok(scripts("PreToolUse", "Bash").includes("hooks/git-hook.mjs"));
});

test("AC-KIT-031: the remote database hook runs before every Bash call", () => {
  assert.ok(scripts("PreToolUse", "Bash").includes("hooks/ask-remote-db.mjs"));
});

test("the compaction hook runs before manual and automatic compaction", () => {
  const groups = config.PreCompact ?? [];
  assert.ok(groups.some((g) => !g.matcher && g.hooks.some((h) => h.command.includes("hooks/compact-handoff.mjs"))));
});

test("the handoff still loads at every session start, compaction included", () => {
  assert.ok((config.SessionStart ?? []).some((g) => !g.matcher && g.hooks.some((h) => h.command.includes("hooks/load-handoff.mjs"))));
  assert.ok(scripts("PreToolUse", "Read").includes("hooks/block-env-access.mjs"));
});
