# agent-kit

A Claude Code plugin that takes work from a GitHub issue to production, with
checks that coding agents can't quietly skip. It also works from Cursor and
Codex.

Agents write code quickly. They also skip a failing hook, relax a test to make
it pass, or report a bug that isn't there. agent-kit is how I deal with that in
my own projects:

- **Reviews come with proof.** The reviewer has to back each blocking finding
  with a failing test. If it can't, the finding is marked as plausible, not
  confirmed.
- **The quality bar doesn't drop quietly.** A commit guard blocks `--no-verify`,
  skipped tests, new lint or type suppressions and lower coverage thresholds. An
  exception needs a written reason on that line.
- **You make the decisions.** You approve the plan, risky migrations, every
  merge and every production deploy.
- **The next session knows where you were.** A short handoff file keeps what is
  true, what comes next and what was already rejected.

It is opinionated: Next.js, Supabase and Vercel. The workflow and the guard are
useful without them, but you would want to edit the rules in
[SPEC.md](SPEC.md).

## Install

In Claude Code:

```text
/plugin marketplace add rafaelmelon/agent-kit
/plugin install agent-kit@rafaelmelon
```

Then, in one of your projects:

```text
/bootstrap-project    # shows what it would add, and asks before writing
/plan-issue 42        # turns an issue into a plan for you to approve
```

[docs/claude-code.md](docs/claude-code.md) covers the rest of the setup. For
other tools, see [Cursor](docs/cursor.md) and [Codex](docs/codex.md).

## What you get

| Step | Command | What happens |
|------|---------|--------------|
| Idea | `/interview-me` | Asks one question at a time and writes the issue |
| Plan | `/plan-issue` | A minimal plan, with a test per acceptance criterion |
| Review | `/review-pr` | A review in a fresh session, with proof |
| Fix | `/fix-review` | Closes one round of findings and replies to each |
| Ship | `/deploy` | Preview, your confirmation, production, then a log check |
| Document | `/update-spec` | Brings the project spec in line with the code |
| Pause | `/handoff` | Saves where you are for the next session |

Behind them there are 8 agents and 16 skills, including debugging, test rules,
GitHub, Supabase, Vercel and browser automation. Project specs and decisions
stay in each project's own repository.

## How it works

An idea becomes a merged, documented change through small steps. Agents do the
typing, and a human signs off the three decisions that matter: the plan, risky
changes such as migrations, and the merge.

```mermaid
flowchart LR
    I[GitHub Issue] --> P["/plan-issue<br>plan-agent"]
    P --> G1{{You approve the plan}}
    G1 --> B["build-agent<br>branch, tests, type check, lint"]
    B --> V["validation-agent<br>pass / warn / fail"]
    V --> R["/review-pr<br>review-agent, fresh session"]
    R --> F["/fix-review"]
    F --> G2{{You merge}}
    G2 --> U["/update-spec<br>spec matches the code"]
```

An example session (illustrative, with a made-up project):

```text
you    > create issue #42: "Add a watchlist to the movie app"
you    > /plan-issue 42
agent  > Minimal plan: 1 migration, 1 API route, 1 component.
         One test per acceptance criterion (AC-MOVIE-001..003). Approve?
you    > Approved.
agent  > Plan posted on #42.
agent  > Branch feat/movie-add-watchlist. 3 commits. tsc, lint, tests: green.
         validation-agent: pass, 1 warning (no index on watchlist.user_id).
you    > (new session) /review-pr 57
agent  > 1 blocking finding, confirmed by a failing test. 2 suggestions.
you    > /fix-review 57
you    > merge
you    > /update-spec
```

## What it is not

- **Not an app or a framework.** There is nothing to run or deploy: it is
  Markdown, a few hooks and some config that agents read.
- **Not an autonomous agent.** It automates the typing, not the decisions. The
  plan, risky migrations and every merge need a human.
- **Not tied to one tool.** `AGENTS.md`, `SPEC.md` and `docs/` are plain
  Markdown. Claude Code, Cursor and Codex adapters are thin translations of the
  same workflow.
- **Not memory in the chat.** State lives in the repo: the spec in files, the
  plan in the issue, the progress in the git branch, and the next step in
  `.agent/handoff.md`. Any tool can pick up where another stopped.
- **Not neutral about stack.** `SPEC.md` is opinionated (Next.js, Supabase,
  Vercel). Fork it and change the rules to fit your own projects.
- **Not a replacement for review.** The review agent works in a fresh session
  and has to prove each blocking finding with a failing test, but a human still reads the PR.

## Session handoff

Each project keeps `.agent/handoff.md`: what is true now, what comes next, what
was decided, and what was tried and rejected (with one line of why). A new
session, in any tool, starts from it instead of from a chat that is gone. It is
local and never committed, so it can hold private details. Chat is disposable;
the repo holds the spec and plan, the branch holds the what, and this file holds
the why. Limits are listed in [docs/workflow.md](docs/workflow.md#session-continuity).

## Tokens and other tools

### Environment variables

Copy `.env.example` to `.env.local` and fill in your tokens:

```bash
cp .env.example .env.local
```

Then register the Supabase token with the agents you use.

Claude Code example:

```bash
claude mcp add supabase --env SUPABASE_ACCESS_TOKEN=<your-token>
```

Cursor and Codex can use MCP config files or their own connector settings. See
`docs/cursor.md` and `docs/codex.md`.

Tokens needed:
- **Supabase PAT**: supabase.com -> Account -> Access Tokens
- **GitHub token**: github.com -> Settings -> Developer settings -> Personal
  access tokens (scopes: `repo`, `read:org`)

### Without the plugin

Any agent can read `AGENTS.md`, `SPEC.md` and `docs/workflow.md` as plain
Markdown. Clone the repository and add it to your workspace:

- **Codex**: `AGENTS.md` is the main contract. See [docs/codex.md](docs/codex.md).
- **Cursor**: uses `.cursor/rules` and `.cursor/mcp.json`; workflows load from
  `.claude/skills/`. See [docs/cursor.md](docs/cursor.md).

### The workflow in one line

```text
GitHub Issue -> /plan-issue <number> -> build -> validation-agent
  -> PR -> /review-pr <number> (fresh session) -> /fix-review <number>
  -> /update-spec
```

See [docs/workflow.md](docs/workflow.md) for the full guide.

## Structure

```text
agent-kit/
├── AGENTS.md               # Provider-neutral agent instructions
├── SPEC.md                 # Canonical rules (R1-R11)
├── CLAUDE.md               # Claude Code compatibility shim
├── CONTRIBUTING.md         # Conventions for this repo
├── .mcp.json               # Shared MCP config
├── .claude-plugin/
│   ├── plugin.json         # Claude Code plugin manifest
│   └── marketplace.json    # Lets /plugin install it from this repo
├── hooks/
│   ├── hooks.json          # Plugin hooks
│   ├── block-env-access.mjs  # Hook entry: keeps agents away from .env
│   ├── env-guard.mjs       # Guard logic (tested in env-guard.test.mjs)
│   ├── env-command.mjs     # Reads shell commands for that guard (tested in env-command.test.mjs)
│   ├── ask-remote-db.mjs   # Hook entry: asks before a remote database write
│   ├── remote-db.mjs       # Finds those writes (tested in remote-db.test.mjs)
│   ├── load-handoff.mjs    # Hook entry: starts each session from .agent/handoff.md
│   ├── compact-handoff.mjs # Hook entry: keeps the handoff across compaction
│   ├── handoff.mjs         # Handoff logic (tested in handoff.test.mjs)
│   ├── git-hook.mjs        # Hook entry: blocks skipped hooks, runs the commit guard
│   ├── git-command.mjs     # Shell command parser (tested in git-command.test.mjs)
│   ├── bypass.mjs          # Ways to skip git hooks (tested in bypass.test.mjs)
│   ├── guard.mjs           # Commit guard rules (tested in guard.test.mjs)
│   ├── coverage.mjs        # Coverage thresholds by key path (tested in coverage.test.mjs)
│   └── guard-diff.mjs      # Builds the diff the guard judges
├── scripts/
│   ├── guard.mjs           # Commit guard for CI: --base <ref>
│   ├── kit.mjs             # kit doctor <folder>, kit bootstrap <project>, kit digest <folder>
│   ├── templates/          # Files bootstrap adds to a project (check-task.mjs)
│   └── validate.mjs        # Repo checks: npm run validate
├── .github/workflows/ci.yml  # Tests, validate and guard on every PR
├── .cursor/
│   ├── rules/              # Cursor project rules
│   └── mcp.json            # Cursor MCP config
├── .claude/
│   ├── skills/
│   │   ├── plan-issue/     # /plan-issue: plan from a GitHub Issue
│   │   ├── review-pr/      # /review-pr: review a PR, proving findings
│   │   ├── fix-review/     # /fix-review: close one review round
│   │   ├── update-spec/    # /update-spec: sync the project spec
│   │   ├── handoff/        # /handoff: rewrite .agent/handoff.md
│   │   ├── bootstrap-project/  # /bootstrap-project: bring a project to the baseline
│   │   ├── interview-me/   # /interview-me: an idea into a GitHub Issue
│   │   ├── deploy/         # /deploy: preview, confirmed production, live-commit check
│   │   ├── debugging/      # Reproduce, isolate, root cause, regression test
│   │   ├── doubt-driven/   # A fresh reviewer tries to disprove a high-stakes decision
│   │   ├── source-driven/  # Check framework APIs against the current official docs
│   │   ├── github/         # GitHub Issues, PRs, Actions
│   │   ├── vercel/         # Deploy, logs, env vars
│   │   ├── supabase/       # Database, migrations, RLS, auth
│   │   ├── browser-automation/  # Playwright
│   │   └── test-rules/     # Which test, at which layer
│   └── agents/
│       ├── pm-agent.md
│       ├── plan-agent.md
│       ├── build-agent.md
│       ├── validation-agent.md
│       ├── review-agent.md
│       ├── spec-divergence-agent.md
│       ├── prod-logs-check.md
│       └── design-to-code-agent.md
└── docs/
    ├── adapters.md
    ├── claude-code.md
    ├── codex.md
    ├── cursor.md
    └── workflow.md
```

## Adding new tooling

| What | Where |
|------|-------|
| New neutral rule | `SPEC.md` |
| New neutral workflow | `docs/workflow.md` |
| New Codex instruction | `AGENTS.md` or `docs/codex.md` |
| New Cursor rule | `.cursor/rules/<name>.mdc` |
| New workflow or skill | `.claude/skills/<name>/SKILL.md` (Claude Code and Cursor) |
| New Claude agent | `.claude/agents/<name>.md` + entry in `.claude-plugin/plugin.json` |

Keep adapter files thin. The workflow should remain understandable to an AI
agent that only reads Markdown.
