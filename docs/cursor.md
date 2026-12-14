# Cursor Setup

Cursor compatibility uses native Cursor project rules, the shared skills, and MCP
configuration while keeping `AGENTS.md` and `SPEC.md` as the neutral source of
truth.

## Files

| File | Purpose |
|------|---------|
| `.cursor/rules/00-core.mdc` | Always-on pointer to the neutral toolkit contract |
| `.cursor/rules/10-workflow.mdc` | Agent-requested workflow guidance |
| `.cursor/rules/20-design.mdc` | Design-to-code guidance |
| `.cursor/rules/30-guardrails.mdc` | Always-on guardrails (SPEC R8–R10) |
| `.claude/skills/*/SKILL.md` | Workflows and tooling skills, shared with Claude Code |
| `.cursor/mcp.json` | Cursor MCP server config |

## Workspace Setup

Add this repo alongside project repos in your Cursor workspace:

```json
{
  "folders": [
    { "path": "agent-kit" },
    { "path": "movie-recommender" }
  ]
}
```

Cursor can read `AGENTS.md` directly, but native `.cursor/rules/*.mdc` files
make the most important guidance easier to keep active.

## Workflows

The workflows are skills, written once in `.claude/skills/<name>/SKILL.md` and
shared with Claude Code. Cursor loads skills from `.claude/skills/` in an open
project, and from `~/.cursor/skills/` for every project. Run them as:

```text
/plan-issue 42
/update-spec
/review-pr 15
/fix-review 15
/handoff
```

To have them in every project, link each skill folder once:

```bash
mkdir -p ~/.cursor/skills && ln -s ~/Dev/agent-kit/.claude/skills/* ~/.cursor/skills/
```

Link into `~/.cursor/skills/`, not `~/.claude/skills/`: Claude Code already gets
them from the plugin and would list each one twice.

There is no `.cursor/commands/` folder: Cursor is replacing commands with
skills, and a second copy would drift. If a skill does not show up, ask Cursor
to run the equivalent workflow from `docs/workflow.md`.

## MCP

Cursor uses `.cursor/mcp.json` for project MCP servers. Keep tokens in your
environment and reference them with placeholders such as
`${env:SUPABASE_ACCESS_TOKEN}`.

Never put token values in `.cursor/mcp.json`.

## Maintenance

When changing a workflow:

1. Update the neutral workflow in `docs/workflow.md`.
2. Update `.claude/skills/<name>/SKILL.md`; Claude Code and Cursor both pick
   it up.
3. Check whether `docs/codex.md` needs the same change.
4. Run `npm run validate`.

## References

- Cursor Rules: https://docs.cursor.com/context/rules
- Cursor MCP: https://docs.cursor.com/en/context/mcp
