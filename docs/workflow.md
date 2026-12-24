# Workflow Guide

How to use agent-kit when working on a personal project with Codex,
Cursor, Claude Code, or another AI coding agent.

## Setup

Add this repo to your workspace alongside project repos:

```json
// rafaelmelon.code-workspace
{
  "folders": [
    { "path": "agent-kit" },
    { "path": "movie-recommender" }
  ]
}
```

Agents should read `AGENTS.md`, `SPEC.md`, and this guide as the neutral
workflow contract. Tool-specific files under `.cursor/` and `.claude/` adapt the
same workflow for agents that support native commands, rules, or skills.

## Tool Entry Points

| Tool | Primary entrypoint | Native adapter |
|------|--------------------|----------------|
| Codex | `AGENTS.md` | `docs/codex.md` |
| Cursor | `AGENTS.md`, `.cursor/rules/*.mdc` | `.claude/skills/` (loaded by Cursor), `.cursor/mcp.json` |
| Claude Code | `~/.claude/CLAUDE.md` -> `SPEC.md` | Plugin: `.claude/skills/`, `.claude/agents/`, `hooks/` (see `docs/claude-code.md`) |
| Other agents | `AGENTS.md`, `SPEC.md`, `docs/workflow.md` | Add only if useful |

## Standard development cycle

The full cycle is: idea → issue → plan → build → validate → review → deploy →
spec sync. Steps 1 and 6 below cover the new ends of it.

### 1. Create a GitHub Issue

If you only have a rough idea, run `/interview-me`: it asks one question at a
time and drafts the issue, which it creates only after you confirm, then hands
it to the PM role.

In the project repo, create a GitHub Issue with:
- A clear title
- Description of the problem or feature
- Any relevant context, screenshots, or links

You can also ask your agent to help draft it: "help me write a GitHub Issue
for adding a watchlist feature to movie-recommender"

### 2. Plan the implementation

Use `/plan-issue 42` when the current tool supports slash commands. Otherwise,
ask the agent to run the `plan-issue` workflow from `docs/workflow.md`.

This will:
- Fetch the issue content
- Read the project spec (if it exists)
- Generate an implementation plan using the Plan role
- Present it for your confirmation
- Post the confirmed plan as a comment on the issue

**Do not start implementing until you confirm the plan.**

### 3. Implement on a feature branch

After confirming the plan, create a branch and implement:

```bash
git checkout -b feat/movie-add-watchlist
```

When another agent or task is already running in the same repo, use a
worktree instead of switching branches (`SPEC.md` R8.3):

```bash
git fetch --prune
git worktree add ../movie-add-watchlist -b feat/movie-add-watchlist origin/main
```

The Build role follows the plan step by step. It will:
- Read existing code before writing
- Implement only what the plan specifies, including the planned tests
- Run type check, lint and tests after finishing

Bug fixes follow the surgical rules in `SPEC.md` R8.1–R8.2. When the cause is
not obvious, the `debugging` skill gives the method: reproduce, isolate, prove
the root cause, then a regression test that fails before the fix. Before a
decision on auth, money, a migration or an irreversible step is built on, the
`doubt-driven` skill has a reviewer with fresh context try to disprove it. And
before code relies on a Next.js, Supabase or Vercel API, `source-driven` checks
it against the current official docs.

### 4. Validate

Run the Validation role (`validation-agent`) before opening the PR. It checks
security, that every AC has a test at the right layer (`test-rules` skill),
regression risk, performance, and migration safety.

### 5. Open a PR and review

```bash
gh pr create --title "feat(movie): add watchlist" --body "Closes #42"
```

Review it from a **fresh session**, so the reviewer does not share the
author's assumptions (`SPEC.md` R8.7):

```text
/review-pr 15
```

Each blocking finding comes with a test that fails on the PR head
(`confirmed`), or a reason no test could show it (`plausible`). The reviewer
runs those tests in a throwaway checkout and leaves nothing on the branch.

When the review asks for changes, close that round with:

```text
/fix-review 15
```

`/fix-review` fixes only what the round raised. Anything new becomes a
follow-up issue.

### 6. Deploy

After the PR is merged, `/deploy` takes the commit live: a checklist, a preview,
and production only after you confirm the commit by name. It says "shipped"
only once the live site serves that commit (if it serves another one, or the
commit cannot be read, it says so instead), and then runs the `prod-logs-check`
agent on the logs written since the deploy. It is not Claude Code's own `/ship`,
which commits, pushes and opens a PR.

### 7. Update The Project Spec

Use `/update-spec` when available. Otherwise ask the agent to run the
`update-spec` workflow manually.

This syncs the project's `docs/` or `SPEC.md` with what was actually built. **Always do this after merging a feature.**

## Session continuity

A long session gets summarised and loses detail, and a new one starts knowing
nothing. So every project keeps one short file, `.agent/handoff.md` (SPEC.md
R11): what is true now, what comes next in order, what was decided and must not
be reopened, and where to resume. It is local and never committed, which is why
it can name real people, accounts and folders that a repository must not.

- **Claude Code** reads it by itself: the plugin's SessionStart hook hands it to
  every new session and adds `.agent/` to `.git/info/exclude` the first time.
  When a long conversation is compacted, a PreCompact hook tells the summary to
  keep what the handoff needs, and the session's first action afterwards is to
  bring the handoff up to date.
- **Cursor and Codex** read it first, as the core rule and `AGENTS.md` say.
- Decisions include the dead ends: `tried X, rejected because Y`, one dated line
  each (R11.6). The branch shows what changed; this line is the why, so the next
  agent does not reopen a question that was already answered.
- The agent rewrites it when a task closes or a decision is made, and `/handoff`
  does it on demand. It is a snapshot under one screen and 8,000 characters,
  never a log: Claude Code cuts what a hook delivers at 10,000, so over that the
  session is told to read the file instead.
- One session per workstream: when the subject changes, start a new session and
  let it begin from the handoff.

**Limits.** It is a file, so it relies on the agent writing to it: `/handoff`
and the close-of-task check in R11.6 are the safeguards, not a guarantee. It is
per project and per machine, not a live channel between agents running at the
same time. For live messaging or shared task state, a tool built for that (an
MCP server such as Concord) can sit alongside it.

## When to use each command

| Situation | Command |
|-----------|---------|
| Starting a new feature or fix | Create a GitHub Issue, then `/plan-issue` or the equivalent prompt |
| About to implement | Confirm the plan first |
| Implementation done, before the PR | `validation-agent` |
| Reviewing someone's PR (or your own) | `/review-pr <number>` in a fresh session |
| Review asked for changes | `/fix-review <number>` |
| After merging a feature | `/update-spec` or the equivalent prompt |
| A task closed, a decision was made, or the session is ending | `/handoff` (the agent also does it unasked) |
| You have an idea but no issue yet | `/interview-me` |
| A merged commit should go live | `/deploy` |
| A project is missing the baseline (no `AGENTS.md`, spec or check tiers) | `/bootstrap-project` |

## When to use each skill

| Need | Skill |
|------|-------|
| Read/create/comment on Issues or PRs | `github` |
| Check deploy status or logs | `vercel` |
| Find the cause of a bug and fix it once | `debugging` |
| Check a high-stakes decision before building on it | `doubt-driven` |
| Rely on a Next.js, Supabase or Vercel API | `source-driven` |
| Query the database or run migrations | `supabase` |
| Verify UI behavior end-to-end | `browser-automation` |
| Decide which test a change needs | `test-rules` |

## Project readiness

The workflows assume each project has git, an `AGENTS.md`, a spec at
`docs/SPEC.md` (`SPEC.md` R2.6), a handoff, CI and the check tiers (R6.4).
See which projects lack what with one command over the workspace folder:

```bash
node <path-to-agent-kit>/scripts/kit.mjs doctor <workspace-folder>
```

It prints one row per project (git, `AGENTS.md`, `CLAUDE.md`, spec, handoff
age, CI, check tiers) and a `flags` column with what to fix. It only checks
whether files exist and reads `package.json` scripts, the git remote, the length
of the handoff (flagged over 8,000 characters) and
`.claude-plugin/plugin.json` (to recognise this toolkit); it never opens secret
files. A project it cannot read shows as `unreadable` and does not stop the table. Add `--json` for scripts, `--stale-days N` to change when a
handoff counts as old (default 14).

To fix one project, run `/bootstrap-project` in it. It shows a dry run, asks
before `git init` or any write, creates only what is missing, and a second run
changes nothing.

The check tiers, placed by cost so agents check often without waiting:

| Script | What it runs | When |
|--------|--------------|------|
| `check:fast` | type check and lint (seconds) | while editing |
| `check:task` | tests related to the changed files (`vitest related`, `jest --findRelatedTests`) | before closing a task |
| `check:full` | `check:fast`, all tests, build | in CI |

### Weekly portfolio digest

One command writes a Markdown page about every GitHub project in the workspace
folder: open pull requests, failing CI on the default branch and stale
handoffs, each with its full URL.

```bash
node <path-to-agent-kit>/scripts/kit.mjs digest <workspace-folder> --out ~/digest.md
```

It finds the projects the same way `kit doctor` does, reads GitHub only through
the `gh` CLI (read-only commands, so `gh auth login` must have been run once),
and makes no model call. A repository `gh` cannot read is listed under "Not
readable" and the digest goes on. `--stale-days N` changes when a handoff counts
as stale (default 14).

To get it every Monday, schedule that command. Both options below are free:

```text
# cron (crontab -e): Mondays at 09:00. cron has a minimal PATH, so name the
# folder of node and gh (here Homebrew's); on macOS cron may need Full Disk Access.
0 9 * * 1 PATH=/opt/homebrew/bin:/usr/bin:/bin node <path-to-agent-kit>/scripts/kit.mjs digest <workspace-folder> --out ~/digest.md
```

```xml
<!-- launchd, ~/Library/LaunchAgents/dev.agent-kit.digest.plist, then:
     launchctl load ~/Library/LaunchAgents/dev.agent-kit.digest.plist -->
<plist version="1.0"><dict>
  <key>Label</key><string>dev.agent-kit.digest</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin</string></dict>
  <key>ProgramArguments</key><array>
    <string>/opt/homebrew/bin/node</string><string>PATH-TO-AGENT-KIT/scripts/kit.mjs</string>
    <string>digest</string><string>WORKSPACE-FOLDER</string><string>--out</string><string>/Users/YOU/digest.md</string>
  </array>
  <key>StartCalendarInterval</key><dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>0</integer></dict>
</dict></plist>
```

In the plist, `Minute` must be there: launchd treats a missing key as "every
value", so without it the job would run 60 times between 09:00 and 09:59. Use
the absolute path of your own `node` (`which node`), because launchd does not
search `PATH` for the program itself.

The digest shows up to 50 open pull requests per repository, and only the newest
run on the default branch, so a failing workflow hidden by a later passing run
is not reported.

A Claude Code scheduled task can run the same command and show the result, but
each run is a model run and counts against your plan's usage; the command above
does not.

## Project spec conventions

Each project keeps its spec at `docs/SPEC.md` (`SPEC.md` R2.6) with:

```markdown
# Project Name

## Overview
What it is, tech stack, live URL.

## Architecture
Key decisions, data model, integrations.

## Features
List of implemented features with ACs.

## Open questions
Unresolved decisions.
```

The spec lives in the **project repo**, not here. This repo is tooling only.
