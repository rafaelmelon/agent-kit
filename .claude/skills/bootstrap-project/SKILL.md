---
name: bootstrap-project
description: Bring one project up to the kit's baseline (AGENTS.md, CLAUDE.md, docs/SPEC.md and the check:fast / check:task / check:full scripts), showing a dry run and asking before git init or any write. Safe to run twice.
---

# /bootstrap-project

Bring one project up to the kit's baseline, so the workflows (`/plan-issue`, `/update-spec`, the handoff, the check tiers) have what they need.

Arguments: $ARGUMENTS (the text typed after `/bootstrap-project`; in a tool that does not fill it in, read them from the message that invoked this skill)

## Usage

```text
/bootstrap-project            # the current project
/bootstrap-project <path>     # another project folder
```

## The script

The writes are done by `scripts/kit.mjs` in this toolkit, so they are the same in every tool and every run. From this skill's real folder (follow the link when it was linked into `~/.cursor/skills/`) it is `../../../scripts/kit.mjs` (Claude Code shows that folder as the skill's base directory). It needs Node 22 and nothing else.

```bash
node <kit>/scripts/kit.mjs bootstrap <path>                     # dry run: lists what it would do
node <kit>/scripts/kit.mjs bootstrap <path> --apply             # creates what is missing
node <kit>/scripts/kit.mjs bootstrap <path> --apply --git-init  # also runs git init
node <kit>/scripts/kit.mjs doctor <workspace-folder>            # readiness of every project
```

## Steps

1. Run the dry run and show its output to the user.
2. If it says `nothing to do`, stop: the project is at the baseline.
3. If the project is not a git repository, ask whether to run `git init`. Never run it without a yes.
4. Ask the user to confirm the writes. Name each file and script it will add.
5. Run `--apply`, adding `--git-init` only when the user said yes in step 3.
6. Report what was written, and every `note:` line, in plain words:
   - **A spec outside `docs/SPEC.md`:** it is reported, not moved (`SPEC.md` R2.6). Moving it is the user's call, in its own change.
   - **A missing tier:** the project has no type check, lint or tests to build it from. Suggest adding the tool first.
7. Suggest filling in the `AGENTS.md` and `docs/SPEC.md` skeletons, and committing on a branch (`SPEC.md` R3).

## What it creates

Only what is missing. It never overwrites a file or an existing `check:*` script, and it never edits a tool's config.

| File | Content |
|------|---------|
| `AGENTS.md` | A skeleton: what the project is, where the spec lives, the check tiers |
| `CLAUDE.md` | `@AGENTS.md`, so Claude Code reads the same instructions |
| `docs/SPEC.md` | A skeleton starting with `# <Project>` (`SPEC.md` R2.2), only when no spec exists |
| `package.json` scripts | `check:fast`, `check:task`, `check:full`, built from the tools the project already has (`SPEC.md` R6.4) |
| `scripts/check-task.mjs` | Runs `vitest related` or `jest --findRelatedTests` on the changed files; added only with a vitest or jest project |

## Never

- Run `git init`, or write any file, without the user's confirmation.
- Move, rename or rewrite an existing spec, `AGENTS.md` or config.
- Open `.env` files (`SPEC.md` R1.2): the script only checks whether files exist and reads `package.json`.
