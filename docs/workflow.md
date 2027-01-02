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

The full cycle is: idea → issue → plan → build → review → deploy →
spec sync. Steps 1 and 5 below cover the new ends of it. `/close-task` then
ends the task (see Closing a task).

### 1. Create a GitHub Issue

If you only have a rough idea, run `/interview-me`: it asks one question at a
time and drafts the issue, which it creates only after you confirm. `/plan-issue`
takes it from there.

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
worktree instead of switching branches (`SPEC.md` R8.3). Run this in the main
checkout: from inside a worktree it would put one inside the other.

```bash
git fetch --prune
git worktree add .claude/worktrees/movie-add-watchlist --no-track -b feat/movie-add-watchlist origin/main
```

Worktrees live inside the project, never next to it, so the workspace folder
lists projects only. The plugin's SessionStart hook keeps `.claude/worktrees/`
out of git through `.git/info/exclude`; in Cursor and Codex, add that line
yourself. If a test runner or linter picks up the copies, exclude
`**/.claude/worktrees/**` in its config.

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

### 4. Open a PR and review

```bash
gh pr create --title "feat(movie): add watchlist" --body "Closes #42"
```

`/review-pr` hands the review to **one subagent with fresh context**, so the
reviewer does not share the author's assumptions (`SPEC.md` R8.7), and no
session is left open. In a tool without subagents, run it from a fresh session:

```text
/review-pr 15
```

Each blocking finding comes with a test that fails on the PR head
(`confirmed`), or a reason no test could show it (`plausible`). The reviewer
runs those tests in a throwaway checkout and leaves nothing on the branch. The
review also covers security, performance, migration safety and the mistakes
AI-written code tends to make, such as swallowed errors.

When the review asks for changes, close that round with:

```text
/fix-review 15
```

Run it in the session that wrote the change. `/fix-review` fixes only what the round raised. Anything new becomes a
follow-up issue.

### 5. Deploy

After the PR is merged, `/deploy` takes the commit live: a checklist, a preview,
and production only after you confirm the commit by name. It says "shipped"
only once the live site serves that commit (if it serves another one, or the
commit cannot be read, it says so instead), and then runs the `prod-logs-check`
agent on the logs written since the deploy. It is not Claude Code's own `/ship`,
which commits, pushes and opens a PR.

### 6. Update The Project Spec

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
  In a linked worktree it hands over the main checkout's handoff. In a workspace
  folder (outside git, with two or more projects in it) it lists the projects
  instead, so open each session in the folder of its project.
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
- One session per workstream: when the subject changes, start a new session in
  that project's folder and let it begin from the handoff.
- A session that another one opened does not open more (R11.7). New work goes to
  an issue or to the handoff.

**Limits.** It is a file, so it relies on the agent writing to it: `/handoff`
and the close-of-task check in R11.6 are the safeguards, not a guarantee. It is
per project and per machine, not a live channel between agents running at the
same time. For live messaging or shared task state, a tool built for that (an
MCP server such as Concord) can sit alongside it.

## Closing a task

A task ends when its pull request is merged or closed, or when you drop it. Run
`/close-task`: it checks that nothing would be lost, updates the handoff, and
asks once before it removes the worktree and archives the session (`SPEC.md`
R11.8). The check is a command of its own:

```bash
node <path-to-agent-kit>/scripts/kit.mjs close-check <worktree>
```

It exits with 1 when there are uncommitted changes, or commits that are neither
on a remote nor in a merged pull request, and also when it cannot tell. It lists
the files git ignores too, because `git worktree remove` deletes those without a
warning. It trusts the remote branches as last fetched, and it does not see
files marked `assume-unchanged` or `skip-worktree`.

## When to use each command

| Situation | Command |
|-----------|---------|
| Starting a new feature or fix | Create a GitHub Issue, then `/plan-issue` or the equivalent prompt |
| About to implement | Confirm the plan first |
| Reviewing someone's PR (or your own) | `/review-pr <number>`: a subagent reviews it |
| Review asked for changes | `/fix-review <number>` |
| After merging a feature | `/update-spec` or the equivalent prompt |
| A task closed, a decision was made, or the session is ending | `/handoff` (the agent also does it unasked) |
| A task is finished, or a child session delivered its result | `/close-task` |
| You have an idea but no issue yet | `/interview-me` |
| A merged commit should go live | `/deploy` |
| A project is missing the baseline (no `AGENTS.md`, `CLAUDE.md` or spec) | `/bootstrap-project` |

## When to use each skill

| Need | Skill |
|------|-------|
| Check deploy status or logs | `vercel` |
| Find the cause of a bug and fix it once | `debugging` |
| Check a high-stakes decision before building on it | `doubt-driven` |
| Rely on a Next.js, Supabase or Vercel API | `source-driven` |
| Query the database or run migrations | `supabase` |
| Decide which test a change needs | `test-rules` |

## Project readiness

The workflows assume each project has git, an `AGENTS.md`, a spec at
`docs/SPEC.md` (`SPEC.md` R2.6), a handoff and CI.
See which projects lack what with one command over the workspace folder:

```bash
node <path-to-agent-kit>/scripts/kit.mjs doctor <workspace-folder>
```

It prints one row per project (git, `AGENTS.md`, `CLAUDE.md`, spec, handoff
age, CI) and a `flags` column with what to fix. It only checks
whether files exist, asks git for each project's worktrees, and reads the git remotes, the length
of the handoff (flagged over 8,000 characters) and
`.claude-plugin/plugin.json` (to recognise this toolkit); it never opens secret
files. Worktrees are listed
under their project, below the table, and a repository with no remote is flagged:
its history is only on your computer. A project it cannot read shows as `unreadable` and does not stop the table. Add `--json` for scripts, `--stale-days N` to change when a
handoff counts as old (default 14).

To fix one project, run `/bootstrap-project` in it. It shows a dry run, asks
before `git init` or any write, creates only what is missing, and a second run
changes nothing.

Which checks to run is up to each project (`SPEC.md` R6.4): list its type check,
lint and test commands in its `AGENTS.md`, so agents use those.

### Weekly portfolio digest

One command writes a Markdown page about every GitHub project in the workspace
folder: open pull requests, failing CI on the default branch, stale handoffs,
worktrees whose pull request is already merged, and repositories with no remote.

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

### Weekly cleanup review

To find what nobody closed, schedule this prompt once a week in a tool that can
list its own sessions, such as the Claude Code desktop app. It is a model run,
so it counts against your plan; the digest command alone does not.

```text
Run `node <path-to-agent-kit>/scripts/kit.mjs digest <workspace-folder>` and list
the open sessions. Propose what to close: merged worktrees, finished child
sessions, and sessions idle for more than 14 days that are not waiting for an
answer. Give the reason for each one. Do not archive, move or delete anything:
I will run /close-task for the ones I accept.
```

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
