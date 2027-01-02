# Claude Code Setup

Claude Code uses this repo in two ways:

| What | How it reaches every project |
|------|------------------------------|
| Workflows, agents, skills, hooks | Installed as the `agent-kit` plugin |
| Canonical rules (`SPEC.md`) | Imported from `~/.claude/CLAUDE.md` |

A plugin cannot load a `CLAUDE.md`, so the always-on rules need the second
step. Without it, the workflows and agents work but `SPEC.md` is only read when
an agent is told to read it.

## Requirements

- Node.js 22 or later on `PATH` (the hooks run with `node`)
- `gh` authenticated (`gh auth status`)
- Optional: `supabase` and `vercel` CLIs for those skills

## 1. Install the plugin

Inside Claude Code:

```text
/plugin marketplace add rafaelmelon/agent-kit
/plugin install agent-kit@rafaelmelon
```

To work on the toolkit itself and see edits without reinstalling, add the local
clone instead. A marketplace added from a local path loads the plugin in place:

```text
/plugin marketplace add ~/Dev/agent-kit
/plugin install agent-kit@rafaelmelon
```

Check it from a terminal:

```bash
claude plugin validate ~/Dev/agent-kit
```

The validator warns that a `CLAUDE.md` at the plugin root is not loaded. That
is expected: the file is there for sessions opened inside this repo.

## 2. Load the rules globally

Clone this repository, for example into `~/Dev/agent-kit`. If your stack or
conventions differ, clone your own fork and edit its `SPEC.md`:

```bash
git clone https://github.com/rafaelmelon/agent-kit.git ~/Dev/agent-kit
```

Then create or edit `~/.claude/CLAUDE.md`:

```markdown
# Personal defaults

@~/Dev/agent-kit/SPEC.md

Project instructions (the project's own AGENTS.md / CLAUDE.md) win when they
are more specific.
```

Pull the clone to update the rules.

## 3. Optional: deny `.env` at the permission level

The plugin hook already blocks `.env` access. For a second layer, add this to
`~/.claude/settings.json`:

```json
{
  "permissions": {
    "deny": ["Read(**/.env)", "Read(**/.env.*)", "Edit(**/.env)", "Edit(**/.env.*)"]
  }
}
```

This also denies `.env.example`, so only add it if you are happy for agents to
read templates through the hook-approved paths instead.

## What you get

| Type | Name | Use |
|------|------|-----|
| Workflow skill | `/plan-issue <n>` | Plan from a GitHub Issue |
| Workflow skill | `/review-pr <n>` | PR review by one subagent with fresh context; blocking findings proven by a failing test |
| Workflow skill | `/fix-review <n>` | Close one review round |
| Workflow skill | `/update-spec` | Sync the project spec after a feature |
| Workflow skill | `/handoff` | Rewrite the project's session handoff (SPEC R11) |
| Workflow skill | `/close-task` | Check for unsaved work, then remove the worktree and archive the session, after your yes (SPEC R11.8) |
| Agent | `plan-agent`, `build-agent`, `spec-divergence-agent`, `prod-logs-check` | Workflow roles |
| Tooling skill | `vercel`, `supabase`, `test-rules` | Tooling and test guidance |
| Hook | `block-env-access` | Denies reads, edits and shell commands that touch `.env` files (see [Secret files](#secret-files)) |
| Hook | `ask-remote-db` | Asks you before a Supabase CLI command that can write to a remote database (see [Remote databases](#remote-databases)) |
| Hook | `load-handoff` | At session start, hands the session `.agent/handoff.md` (over about 9,900 characters, an order to read it plus its Next and Resume) and keeps `.agent/` and `.claude/worktrees/` out of git (SPEC R8.3, R11). In a linked worktree it uses the main checkout's handoff; in a folder that only holds projects it lists them instead. After a compaction, it first asks the session to bring the handoff up to date |
| Hook | `git-hook` | Denies every way to skip the git hooks that it can read (see [Skipping hooks](#skipping-hooks)), and runs the commit guard on every `git commit` (SPEC R8.10) |
| Hook | `compact-handoff` | Before a compaction, tells the summary to keep everything `.agent/handoff.md` needs. Never blocks |

## Model tiers

Each agent declares a `model:` in its frontmatter (SPEC.md R7.7), so cheap,
bounded roles do not run on the most expensive model. Tiers are aliases, never
pinned model IDs, so they follow new releases without edits. `inherit` means
"whatever model the session runs".

| Agent | Tier | Why |
|-------|------|-----|
| `plan-agent` | `inherit` | Architecture judgement; a weak plan costs more downstream than the tokens saved |
| `build-agent` | `inherit` | Writes production code; the most expensive role to get wrong |
| `spec-divergence-agent` | `sonnet` | Read-only code-vs-spec diff; drafts need user approval |
| `prod-logs-check` | `haiku` | Reads production log lines and counts them; it never changes anything and runs only after a deploy |

Only `prod-logs-check` uses `haiku`, on purpose: it reads and counts log lines,
and every other role produces a judgement the user acts on. To change a tier,
edit the agent's frontmatter and bump the plugin version. A cheaper session
also downgrades the `inherit` roles. `/review-pr` starts a general-purpose subagent, which
runs on the session's own model.

Workflow skills run when you type `/<name>`, and the model may also start one
when your request matches its description (Cursor does the same). So every
workflow shows its result and waits for your confirmation before it posts,
commits or pushes anything.

Plugin components are namespaced: when a name clashes, use
`/agent-kit:review-pr` or the agent `agent-kit:plan-agent`.

Inside this repo the same skills also load as project files, so you may see
each one twice. Either is fine.

## Secret files

The hook judges each command in a Bash call:

- **Denied:** reading, copying or writing a secret `.env` file; a wildcard that
  can match one (`cat .e*`); a recursive `grep` over a folder that holds one,
  up to three levels down, also when the folder is written `$PWD`, `$HOME` or
  `{apps/web,src}` (a list that expands to more than 64 paths is denied, since
  it cannot be read in full). Use `git grep`, or add `--exclude='.env*'`.
  Naming one next to a pipe into a command that opens files, a `$( … )`, a piped
  `{ … }` or `$_` is denied too, because the name could reach a command that
  opens it. So is sending the names of a wildcard to a file
  (`ls .e* > list`): `/dev/null` and `2>&1` are fine.
- **Allowed:** naming one without opening it, in a commit message, `echo`, `ls`
  or `git check-ignore`, also inside `bash -c '…'` or a plain `( … )` group
  when nothing carries its output on; templates such as `.env.example`; and
  `.envrc`.

A mention it cannot explain, such as one inside a Python heredoc, is denied. It
stops accidents, not a determined bypass: it does not see `find -exec`,
`rg -uu`, a folder listing piped to a command that opens files
(`ls -a | xargs cat`), a name kept in a variable from an earlier call (it
reads `$PWD` and `$HOME` only; `$OTHER` is unknown), a brace sequence
(`h{1..9}`) or `~+`, which it does not expand, or a script that opens the file. It lists file names and never opens a secret file.

## Remote databases

The plugin's Supabase MCP server runs with `--read-only`, and the
`ask-remote-db` hook asks you before a Supabase CLI call that can write to a
remote database (SPEC.md R9.7):

- **`db push`, `db pull`, `db remote commit`, `migration repair`:** always,
  unless the call says `--local`. A pull also records the migration in the remote
  history. `db remote commit` is the old name of `db pull` (CLI 2); asking is the
  safe side while it is unconfirmed that it records the history too. CLI 3 made
  them local by default, but the hook cannot tell which version runs.
- **`backups restore`, `pull`:** always; they have no local form. `pull` records
  the pulled migration in the remote history too.
- **`db reset`, `db query`, `migration up`, `migration down`,
  `migration squash`, `seed buckets`:** when aimed at a remote with `--linked`,
  `--remote`, `--project-ref` or `--db-url`.

It does not ask when a package manager only installs the CLI (`npm install
supabase`, `pnpm add supabase`); `npx`, `pnpm dlx` and `npm exec` still do. Nor for a local URL, `--dry-run`, `db pull --declarative`, or a
`db query` that only reads: inline SQL made of `select`, `with`, `explain` or
`show`, or the CLI 3 flag `--read-only`. It does ask when it cannot be sure, as
with SQL in a file or a variable, or with a comment in it. In an unattended `-p`
run nobody can answer, so the call is denied.

It does not see a write inside an npm script or a script file, a direct `psql`,
a launcher it does not know, or a `select` that calls a function with side
effects.

To let one project write through MCP, add a second server to that project's own
`.mcp.json`, limited to it:

```json
{
  "mcpServers": {
    "supabase-write": {
      "command": "npx",
      "args": ["-y", "@supabase/mcp-server-supabase@latest", "--project-ref=<project-ref>"],
      "env": { "SUPABASE_ACCESS_TOKEN": "${SUPABASE_ACCESS_TOKEN}" }
    }
  }
}
```

Cursor and Codex do not run these hooks. Cursor gets the read-only server from
`.cursor/mcp.json`; the rest relies on the written rules.

## Commit guard

An agent under pressure to get a check green can lower the bar instead of
fixing the code. Before each `git commit` that Claude runs through its Bash
tool, the guard reads the lines the commit adds and removes, and denies the
commit when it finds one of these (SPEC.md R8.10):

| Pattern | What counts |
|---------|-------------|
| `type-or-lint-suppression` | A new `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` or `eslint-disable` in a JS or TS file |
| `skipped-or-focused-test` | A new `.skip`, `.only`, `xit`, `xdescribe` or `xtest` in a test file |
| `deleted-test` | A test file deleted while the code it tests stays |
| `fewer-assertions` | A changed test file with fewer `expect(` and `assert` calls than before |
| `lowered-coverage-threshold` | A coverage threshold lowered or removed in a vitest, jest, nyc, c8 or codecov config, matched by its key path, so a new per-path threshold never counts as a lowered one |
| `weakened-lint-rule` | An ESLint rule turned from `error` to `warn` or `off` |

Only added lines count, so existing debt never blocks a commit. Each finding
names the file, the line and the pattern. The guard judges exactly what the
commit records: the index, or, for `git commit -a`, `git commit <paths>` or a
`git add`, `git rm` or `git mv` (of one file) earlier in the same command line,
a temporary copy of the index with those steps replayed. Stray untracked or unstaged files never count.
CI runs the same rules over a
branch with `node scripts/guard.mjs --base origin/main`, which exits 1 when it
finds anything.

To run it on the pull requests of another project, save this there as
`.github/workflows/agent-kit-guard.yml`. It is a job of its own, so your test
runner never picks up the kit's tests:

```yaml
name: Commit guard

on: pull_request

permissions:
  contents: read

jobs:
  guard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/checkout@v4
        with:
          repository: rafaelmelon/agent-kit
          path: .agent-kit
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: node .agent-kit/scripts/guard.mjs --base "origin/${{ github.base_ref }}"
```

**It does not detect** assertions moved into helpers or made weaker,
thresholds held in variables, environment variables or CLI flags, new coverage
excludes, `tsconfig` strictness, other languages, a directory moved with
`git mv` in the same command line, or commits made outside Claude's Bash
tool, such as in your own terminal. When the hook cannot read the changes at
all (outside a repository, or after a `cd` it cannot follow), it lets the
commit through rather than block blindly.

**Exceptions.** When the user wants the change, say why on the flagged line:

```ts
// @ts-ignore guard-allow: upstream types are wrong, fixed in v3
```

The reason needs at least 10 characters. A legitimate conditional skip, such
as Playwright's `test.skip(browserName === "webkit", "...")`, is flagged too:
add `guard-allow` with the reason. A whole-file finding (a deleted test,
fewer assertions, a removed threshold) has no line, and JSON files such as
`package.json` cannot hold a comment, so both take a trailer in the commit
message, passed with `-m`:

```text
Guard-Allow: src/math.test.ts: replaced by the e2e suite
```

The hook cannot read a message given with `-F`, `-C` or the editor, and says
so. In CI the trailer is read from the branch's commit messages.

### Skipping hooks

The hook denies, with the form it found and SPEC.md R8.10 in the reason:

- `--no-verify` on `git commit`, `push`, `merge`, `pull`, `am` and `rebase`, and `git commit -n` / `git am -n`;
- `git -c core.hooksPath=…` on a command that runs hooks, and `git config core.hooksPath …` (set or unset);
- `HUSKY=0`, `HUSKY_SKIP_HOOKS=1`, `LEFTHOOK=0` and `SKIP=…`, before the git call, before a `bash -c` or `eval` that runs it, or exported earlier in the same command line;
- a git alias that expands to any of these, set with `git -c alias.…` or in the repository or user config;
- any of these inside `bash -c` / `sh -c`, `eval`, `$(…)` or backticks, or behind `sudo`, `env` and similar wrappers.

`git merge -n` and `git rebase -n` mean `--no-stat`, so they stay allowed, and
so does `HUSKY=0 npm install`. It does not see `GIT_CONFIG_*` variables,
`--config-env`, a wrapper given by path (`/usr/bin/env git …`) or not in its
list (`timeout`, `nice`, `xargs`), ANSI-C quoting (`bash -c $'…'`), a shell
that reads its commands from stdin (`echo '…' | bash`, `bash <<EOF`), or a
script file that runs git.

**Off switch.** A project where the guard misfires can turn it off in its
`.claude/settings.json`:

```json
{ "env": { "AGENT_KIT_GUARD": "off" } }
```

The `--no-verify` block has no off switch.

## Maintenance

- New agent: add `.claude/agents/<name>.md` with `name`, `description` and
  `model` frontmatter (see Model tiers), and list it in
  `.claude-plugin/plugin.json` (the manifest lists agent files one by one).
- New skill: `.claude/skills/<name>/SKILL.md` with frontmatter. The manifest
  scans the folder, so no manifest change is needed.
- Keep `SPEC.md`, `AGENTS.md`, `CLAUDE.md` and every `SKILL.md` within the
  SPEC.md R1.6 byte budgets: `wc -c` them after a large edit.
- Bump `version` in `.claude-plugin/plugin.json` when you want installed copies
  to update.
- Hook changes: run `node --test 'hooks/*.test.mjs'`, then
  `node scripts/guard.mjs --base origin/main`.
