# Contributing

This document covers conventions for working in this tooling repo itself. For project-specific conventions, see each project's own docs.

## Where things go

| What | Where |
|------|-------|
| Neutral rule | `SPEC.md` |
| Neutral workflow | `docs/workflow.md` |
| Workflow or skill | `.claude/skills/<name>/SKILL.md` (Claude Code and Cursor) |
| Claude agent | `.claude/agents/<name>.md` and an entry in `.claude-plugin/plugin.json` |
| Cursor rule | `.cursor/rules/<name>.mdc` |
| Codex instruction | `AGENTS.md` or `docs/codex.md` |

Keep adapter files thin: the workflow should make sense to an agent that only
reads Markdown. `AGENTS.md` shows the full folder structure.

## Adding a new workflow

Workflows (`/plan-issue`, `/review-pr`, ...) are skills, written once: Claude
Code and Cursor both run `.claude/skills/<name>/SKILL.md` as `/<name>`. Never
add a copy under `.cursor/commands/` or `.claude/commands/`: `npm run validate`
fails on it.

1. Update the neutral workflow in `docs/workflow.md` if behavior changes.
2. Create or update `.claude/skills/<name>/SKILL.md`.
3. Follow the format: title, usage, steps, output, next step.
4. Reference the role it invokes: Plan, Build, Review, or Spec Divergence.
5. Start it with `name`, `description` and, when it takes arguments,
   `argument-hint` frontmatter, and reference `$ARGUMENTS`.

## Adding a new skill

1. Create `.claude/skills/<name>/SKILL.md`
2. Start it with YAML frontmatter: `name` and a `description` that says when to
   use it. Claude Code ignores a skill without them.
3. Include: when to use, prerequisites, key operations, examples

## Adding a new agent

1. Create `.claude/agents/<name>.md`
2. Start it with YAML frontmatter: `name`, `description` (when to delegate),
   `model` (`inherit` or a tier alias, see `SPEC.md` R7.7), and optionally
   `tools`
3. Define: role, responsibilities, inputs, outputs, constraints
4. List the file under `agents` in `.claude-plugin/plugin.json`

## Checks

CI (`.github/workflows/ci.yml`) runs these on every pull request. Run them
before committing; they need Node 22 and no `npm install`:

```bash
npm test
npm run validate
npm run guard -- --base origin/main
```

`validate` prints each violation as `file: [rule] message. Fix: hint`.

To see how ready the projects in a workspace folder are, run
`npm run doctor -- <folder>`, and `npm run digest -- <folder>` for the weekly
digest (see `docs/workflow.md`, Project readiness).

## Changing hooks

The guard rules and their tests hold the very patterns the guard looks for
(`@ts-ignore`, `.skip(` and so on). Each line that holds one as a literal ends
with `guard-allow: pattern definition`, so this repo passes its own guard.

## Adding a new adapter

1. Keep the neutral source of truth in `AGENTS.md`, `SPEC.md`, and `docs/`.
2. Add setup notes in `docs/<tool>.md`.
3. Add native files only where the tool benefits from them.
4. Update `docs/adapters.md`, `README.md`, and `AGENTS.md`.

## Git conventions (applies to this repo)

### Branch naming

```text
feat/<slug>   — new command, skill, or sub-agent
fix/<slug>    — fix incorrect behavior in existing tooling
docs/<slug>   — documentation only
chore/<slug>  — maintenance, cleanup
```

### Commit format

Follow [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<scope>): <subject>
```

Examples:

- `feat(skills): add react-native skill`
- `fix(commands): correct plan-issue step order`
- `docs(spec): add R5 tech stack rules`

### PR format

PR title follows the same format as commits.
