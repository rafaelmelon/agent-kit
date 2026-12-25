---
name: plan-issue
description: Generate an implementation plan from a GitHub Issue, show it for confirmation, and post it on the issue only once the user approves; never writes code
argument-hint: <issue-number> [owner/repo]
---

# /plan-issue

Generate an implementation plan from a GitHub Issue.

Arguments: $ARGUMENTS (the text typed after `/plan-issue`; in a tool that does not fill it in, read them from the message that invoked this skill)

## Usage

```text
/plan-issue <issue-number>
/plan-issue <issue-number> <owner/repo>
```

## Steps

1. Fetch the GitHub Issue with the `gh` CLI:
   - Title, description, labels, comments, linked PRs

2. Read the persistent spec for the relevant project (in the project repo):
   - `docs/SPEC.md` (`SPEC.md` R2.6), or a root `SPEC.md` and other `docs/` files if they exist
   - Skip if no spec exists yet

3. Invoke the **Plan Agent** to generate the implementation plan:
   - Summary of what will be built
   - Files to create / modify / delete (with reasoning)
   - Key decisions and trade-offs
   - Testing strategy
   - Acceptance criteria derived from the issue description, each one observable
   - Deferred work kept apart from out-of-scope work (`SPEC.md` R8.9)
   - Open questions: ask them before planning when the issue is vague or
     contradicts an earlier decision

4. Present the plan to the user and wait for their confirmation. Nothing is
   posted and nothing is implemented before it.

5. Once the user confirms, post the plan (with any changes they asked for) as a
   comment on the GitHub Issue with `gh issue comment`.

## Output

- The plan shown in the conversation
- After confirmation: a comment on the GitHub Issue with the full plan

## Next step

Implement on a feature branch following `SPEC.md` R3. After implementation, run `/update-spec`.
