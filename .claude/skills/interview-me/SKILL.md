---
name: interview-me
description: Turn a rough idea into a well-formed GitHub Issue by asking one question at a time, then hand it to /plan-issue. Use when the user has an idea but no issue yet, or says they want to build something and has not said what done looks like.
---

# Interview me

The kit starts from a GitHub Issue (SPEC.md R4.1). This is the step before it: an idea in the user's own words becomes an issue that `/plan-issue` can plan.

Arguments: $ARGUMENTS (the idea, if the user typed it after `/interview-me`; otherwise ask for it in one sentence)

## How to interview

- **One question at a time.** Wait for the answer before the next. Never a list of questions.
- **Offer a recommended answer** when you have a reasonable default, so the user can say "yes" instead of writing. Keep each question short and in the user's language (SPEC.md R10.4).
- **Read before you ask.** If the project's `AGENTS.md`, `docs/SPEC.md` or the code answers a question, use that instead of asking.
- **Stop when the issue is clear,** not when a checklist is full. Usually five to eight questions.

## What to find out, in this order

1. **Intent:** what problem this solves and for whom, in one sentence. What would be true when it is done.
2. **Scope:** what is in. The smallest version that is worth shipping first.
3. **Acceptance criteria:** observable statements, each testable. Number them `AC-<PROJECT>-<NNN>` with the project's prefix (SPEC.md R2.3, R2.4), continuing after the highest one already in the spec.
4. **Deferred versus out of scope:** work that is committed for a later issue is *deferred*; work that is excluded is *out of scope*. Keep the two apart (SPEC.md R8.9).
5. **Constraints and risks:** auth, money, data or migrations involved (the issue should say so, and `doubt-driven` may apply later), deadlines, anything that must not change.
6. **Where it lives:** the repository, and a title in the form `<type>(<scope>): <subject>`.

## Output

1. Show the draft issue in full: title, Intent, Scope, Acceptance criteria, Deferred, Out of scope, Open questions.
2. Ask the user to confirm or change it. Create nothing before that.
3. On confirmation, create it with `gh issue create` in the project's repository, and give the issue's full URL (SPEC.md R10.3).
4. Hand off: re-read the issue once for gaps (a criterion nobody could observe, a missing edge case, a contradiction with an earlier decision) and ask about them, then the user runs `/plan-issue <number>`.

## Never

- Create the issue, or any label or milestone, without the user's confirmation.
- Plan or write code: this skill ends at the issue.
- Put private details (local paths, other private project names) in a public repository's issue.
