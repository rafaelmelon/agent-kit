# agent-kit

[![CI](https://github.com/rafaelmelon/agent-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/rafaelmelon/agent-kit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A Claude Code plugin that takes work from a GitHub issue to production, and
catches the shortcuts coding agents take on the way. The workflows also run in
Cursor and Codex.

Agents write code quickly. They also skip a failing hook, relax a test to make
it pass, or report a bug that isn't there. agent-kit deals with that:

- **Reviews come with proof.** Every blocking finding needs a test that fails on
  the pull request. Without one, it is labelled plausible, not confirmed.
- **The quality bar doesn't drop quietly.** A commit guard blocks `--no-verify`,
  skipped tests, new lint or type suppressions and lower coverage thresholds.
  An exception needs a written reason.
- **You make the decisions.** The workflows stop and ask you before they post a
  plan, push code or deploy to production, and they never merge.
- **The next session knows where you were.** A short handoff file keeps what is
  true, what comes next and what was already rejected.

This is what an agent gets when it skips a failing test and tries to commit:

```text
pay.test.ts:2 [skipped-or-focused-test]
  Make the test pass instead of skipping it, and never commit a focused test.
```

The kit is built with its own workflow. In
[pull request #17](https://github.com/rafaelmelon/agent-kit/pull/17), the review
found two bugs in the commit guard itself, and proved both with a failing test
before the merge.

## Quick start

You need [Claude Code](https://code.claude.com/docs), Node.js 22 or later, and
the [GitHub CLI](https://cli.github.com) signed in (`gh auth login`).

Inside Claude Code:

```text
/plugin marketplace add rafaelmelon/agent-kit
/plugin install agent-kit@rafaelmelon
```

Restart Claude Code, open one of your projects and plan a real issue:

```text
/plan-issue 42
```

You get a plan with a test for each acceptance criterion. Nothing is posted or
built until you approve it.

Two optional steps:

- `/bootstrap-project` adds the files the workflows look for (`AGENTS.md`,
  `CLAUDE.md`, `docs/SPEC.md`). It creates only what is missing, and asks first.
- [Load the rules in every session](docs/claude-code.md#2-load-the-rules-globally).
  A plugin can't do that by itself.

## Commands

| Step | Command | What happens |
|------|---------|--------------|
| Idea | `/interview-me` | Asks one question at a time and writes the issue |
| Plan | `/plan-issue <n>` | A minimal plan, with a test per acceptance criterion |
| Review | `/review-pr <n>` | A review by a subagent with fresh context, with proof |
| Fix | `/fix-review <n>` | Closes one round of findings and replies to each |
| Ship | `/deploy` | Preview, your confirmation, production, then a log check |
| Document | `/update-spec` | Brings the project spec in line with the code |
| Pause | `/handoff` | Saves where you are for the next session |
| Close | `/close-task` | Checks for unsaved work, then removes the worktree and archives the session, if you agree |

There are 4 agents and 15 skills in total. Besides the commands, they cover
debugging, choosing the right test, checking an API against its current docs,
challenging a risky decision, Supabase and Vercel.

## How it works

```mermaid
%%{init: {"flowchart": {"nodeSpacing": 20, "rankSpacing": 25}}}%%
flowchart LR
    I[GitHub issue] --> P["/plan-issue"]
    P --> G1{{You approve}}
    G1 --> B["Build and test"]
    B --> R["/review-pr"]
    R --> G2{{You merge}}
    G2 --> D["/deploy"]
```

A shortened session, with a made-up project:

```text
you    > /plan-issue 42
agent  > Plan: 1 migration, 1 API route, 1 component.
         One test per acceptance criterion (AC-MOVIE-001 to 003). Approve?
you    > Approved. Build it.
agent  > Branch feat/movie-add-watchlist. Type check, lint and tests pass.
         Open the pull request?
you    > Yes.

you    > /review-pr 57
         (a reviewer that has not seen this conversation)
agent  > 1 blocking finding, confirmed by a failing test. 2 suggestions.
you    > /fix-review 57
```

The state lives in files, not in the chat: the plan in the issue, the spec in
the repository, and the next step in `.agent/handoff.md`. That file stays on
your machine and is never committed. The
[workflow guide](docs/workflow.md) explains each step.

## What it adds to Claude Code

Read this before you install it. A plugin runs with your permissions.

**Hooks.** They are plain Node.js scripts with no dependencies, and they make no
network calls.

| When | What the hook does |
|------|--------------------|
| Before a commit | Blocks the ways around git hooks, and commits that lower the quality bar |
| Before a file or shell command | Blocks access to secret `.env` files |
| Before a Supabase command | Asks you first if it can write to a remote database |
| When a session starts | Loads `.agent/handoff.md`, or lists the projects if the folder only holds projects. Keeps `.agent/` and `.claude/worktrees/` out of git through `.git/info/exclude` |
| Before a compaction | Tells the summary to keep what the handoff needs |

**MCP servers.** They connect the agent to other tools. Claude Code starts all
three when the plugin is enabled. The workflows run without them, so turn off the
ones you don't use in `/mcp`.

| Server | Where it runs | What it needs |
|--------|---------------|---------------|
| Supabase, read-only | On your machine, latest version from npm | `SUPABASE_ACCESS_TOKEN` in your shell environment |
| Playwright | On your machine, latest version from npm | Nothing: it drives a local browser |
| PostHog | On PostHog's servers | A PostHog account |

**Context.** The agent and skill descriptions add about 1,400 tokens to each
session, before any MCP tools. The commands use your normal Claude plan.

## Is it for you?

**It fits** if you work from GitHub issues and pull requests, let agents write
much of the code, and want to approve the decisions that matter. It is written
for one person or a small team.

**It is opinionated.** The rules assume Next.js, Supabase and Vercel. The
workflow, the review and the handoff work without them. Fork the repository and
edit [SPEC.md](SPEC.md) to use your own rules.

**It has limits:**

- The hooks stop accidents, not a determined bypass. They are not a sandbox.
- No hook stops a merge, a push or a production deploy. Asking you first is a
  written instruction. To enforce it, protect your main branch on GitHub.
- The commit guard reads JavaScript and TypeScript, and sees only the commits
  that Claude makes. To cover the rest, [run it in CI](docs/claude-code.md#commit-guard).
- A review with proof still doesn't replace reading the pull request.

[docs/claude-code.md](docs/claude-code.md) lists what each guard does not detect.

## Other tools

| | Claude Code | Cursor | Codex |
|---|---|---|---|
| Workflows | Commands | Commands | By asking for them |
| Rules | Yes | Yes | Yes |
| Hooks and commit guard | Yes | In CI only | In CI only |
| Handoff | Loaded automatically | Read by the agent | Read by the agent |
| Setup | [Guide](docs/claude-code.md) | [Guide](docs/cursor.md) | [Guide](docs/codex.md) |

## Update, pause or remove

Run these in a terminal, then restart Claude Code. To update:

```bash
claude plugin marketplace update rafaelmelon
claude plugin update agent-kit@rafaelmelon
```

To pause it (`enable` brings it back):

```bash
claude plugin disable agent-kit@rafaelmelon
```

To remove it:

```bash
claude plugin uninstall agent-kit@rafaelmelon
```

To turn off only the commit guard in one project, add this to its
`.claude/settings.json`. Skipping git hooks with `--no-verify` stays blocked:

```json
{ "env": { "AGENT_KIT_GUARD": "off" } }
```

## Contributing

Found a way around a guard, or a command blocked for no reason? Open an
[issue](https://github.com/rafaelmelon/agent-kit/issues) with the exact command.
Those reports are the most useful ones.

To change the kit, start with [CONTRIBUTING.md](CONTRIBUTING.md). The tests need
Node.js 22 and no install: `npm test`.

## License

[MIT](LICENSE), by [Rafael Melón](https://rafaelmelon.com).
