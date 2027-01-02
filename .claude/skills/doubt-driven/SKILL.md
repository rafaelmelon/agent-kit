---
name: doubt-driven
description: Before a high-stakes decision stands, a reviewer with fresh context tries to disprove it, and the answer is recorded with the decision. Use when a decision touches auth, money, migrations or an irreversible operation, before building on it.
---

# Doubt-driven decisions

An in-flight complement to SPEC.md R8.7. A review after the code is written finds defects; this checks the *decision* before anything is built on it. The author of a decision is the worst person to find its hole, so a reviewer who did not make it tries to break it.

## When it applies

Only for decisions that are expensive or impossible to undo:

- **Auth and permissions:** who can read or change what, session and token handling, RLS policies.
- **Money:** prices, charges, refunds, anything that moves or counts value.
- **Migrations and data:** schema changes, backfills, deletes (SPEC.md R9).
- **Irreversible operations:** production deploys, force pushes, deleting branches or data, anything sent outside.

Do not use it for ordinary choices (naming, layout, which helper to call). It costs an extra model run, so it is not free: ask the user first, naming the decision and why it qualifies.

## Steps

1. **State the decision** in three lines: what you will do, what you rejected, and why. Include the assumption it rests on most.
2. **Start a reviewer with fresh context:** a subagent (a new session only where the tool has none) that gets only those three lines, the relevant files and the issue. Do not give it your reasoning history; that is what would bias it.
3. **Give it one job:** find a concrete way this decision fails (an input, a user, a sequence, a race, a missing case), and say what evidence would settle it. It reports `holds`, `fails` or `unclear`, with the scenario.
4. **Settle each objection** by evidence, not by argument: run the scenario, read the code or the docs (`source-driven`), or write the failing test (`debugging`). An objection you cannot test is `unclear`, and the user decides.
5. **Record the outcome** with the decision: the objections raised, how each was settled, and what changed. A rejected option and why goes into the handoff's Decisions (SPEC.md R11.6).

## Rules

- The reviewer attacks the decision; it does not rewrite the plan or the code.
- A `fails` that you cannot refute changes the decision, and the user is told.
- A decision that survived has still only survived the scenarios tried; say which.
- Never skip the user's confirmation on the irreversible step itself because the review came out clean.
