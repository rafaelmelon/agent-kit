# Adapter Guide

Adapters translate the neutral agent-kit workflow into tool-native formats.
They should stay small, boring, and easy to compare.

## Core Principle

The neutral source of truth is:

- `AGENTS.md`: repository identity and default agent behavior
- `SPEC.md`: canonical rules
- `docs/workflow.md`: development workflow

Adapters may reference, summarize, or expose these docs in a native format. They
must not introduce a competing workflow.

## Current Adapters

| Tool | Adapter files | Purpose |
|------|---------------|---------|
| Codex | `AGENTS.md`, `docs/codex.md` | Plain Markdown instructions and Codex workflow notes |
| Cursor | `.cursor/rules/`, `.cursor/mcp.json`; workflows from `.claude/skills/` | Native rules and MCP config; Cursor loads the shared skills itself |
| Claude Code | `CLAUDE.md`, `.claude/`, `.claude-plugin/`, `hooks/` | Plugin with skills, agents and hooks; global rules via `~/.claude/CLAUDE.md` (see `docs/claude-code.md`) |

The root `.mcp.json` remains available for tools that support a shared MCP
configuration. Cursor gets its own `.cursor/mcp.json` because Cursor expects
project-specific MCP config there.

## Adapter Rules

- Keep provider-specific wording in provider-specific files.
- Keep core workflow changes in `docs/workflow.md` first.
- Workflows exist once, as skills in `.claude/skills/`. Never copy one into a
  tool-specific folder; `npm run validate` fails on `.cursor/commands/` or
  `.claude/commands/`.
- Prefer references to neutral docs over copying long sections.
- `model:` in agent frontmatter is honoured only by Claude Code; Cursor and
  Codex ignore it and pick the model per chat or session.
- Use environment variable placeholders for MCP and CLI examples.
- Never store secrets, tokens, project credentials, or local `.env` values.

## Adding A New Adapter

1. Confirm the target tool's native instruction format.
2. Add a short setup doc under `docs/<tool>.md`.
3. Add native rule/command/config files only when the tool benefits from them.
4. Update `README.md`, `AGENTS.md`, and this guide.
5. Check that the same workflow remains usable by an agent that only reads
   Markdown.
