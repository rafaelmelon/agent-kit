---
name: review-pr
description: Review a GitHub pull request against its issue's acceptance criteria, the project spec and SPEC.md, proving blocking findings with a failing test before reporting them
argument-hint: <pr-number> [owner/repo]
---

# /review-pr

Review a pull request against its acceptance criteria, the project spec and `SPEC.md`. Flag real issues, not style preferences.

Arguments: $ARGUMENTS (the text typed after `/review-pr`; in a tool that does not fill it in, read them from the message that invoked this skill)

## Usage

```text
/review-pr <pr-number>
/review-pr <pr-number> <owner/repo>
```

## Steps

0. **Hand it to one reviewer.** Unless you are that reviewer, start exactly one subagent with fresh context (a general-purpose one, never a fork of this conversation) and do not open a session.
   - Give it only the PR number and repository, the path of this file and of the project spec, and this order: "You are the reviewer. Follow steps 1 to 5 and return the report. Start no other agent or session, and post nothing."
   - Do not give it your opinion of the change or this conversation: that is what would bias it.
   - When it returns, do step 6 here. A second round gets a new subagent.
   - No subagents in this tool: if this conversation planned, wrote or already reviewed the change, recommend a fresh session. Continue here only if the user insists, and mark the review "not independent".
1. **Read** the PR with the `gh` CLI (title, description, diff, comments, `gh pr checks`), its linked issue for the ACs, and the project spec if it exists.
2. **Choose the depth** from the diff size and state it in the report:
   - **Lean** (≤ ~150 changed lines): one pass with the checklist.
   - **Deep** (larger, or touching auth, payments, migrations or RLS): the same pass, then a second one only for failure paths and security.
3. **Check** the change against the checklist and the AI debt list.
4. **Prove** every blocking finding as below. Drop the refuted ones.
5. **Fact-check the report:** every `file:line` resolves at the PR head, every named function or flag exists, CI claims match `gh pr checks`, and the decision matches the findings.
6. **Show it** to the user. Post it as a GitHub review only after they approve the text. GitHub refuses "request changes" on the user's own PR: post it there with `gh pr review <n> --comment`.

## Review checklist

- [ ] Every AC is met, and has a test at a layer that can observe it (`test-rules` skill) and that would fail if the behavior regressed
- [ ] Flows the change was not meant to alter still work; no assertion was removed or weakened
- [ ] TypeScript strict, no unexplained `any`; no dead code
- [ ] No secrets in code, comments or logs; `.env.example` lists new env vars
- [ ] Personal data is not logged, or sent to the client, without need
- [ ] New dependencies are maintained and have no known vulnerabilities (`npm audit`)
- [ ] Input validated and errors handled at system boundaries; authorization on every new route and server action; no SQL injection, XSS or unsafe `dangerouslySetInnerHTML`
- [ ] RLS with policies on every new table, `service_role` never in client code, migrations follow `SPEC.md` R9
- [ ] Performance: no N+1 queries, no missing index for a new query, no unbounded loop, list or payload, no needless client bundle growth
- [ ] Branch and commits follow `SPEC.md` R3; the spec is updated, or `/update-spec` is the next step

## AI debt

Mistakes AI-written code makes and human-written code rarely does. Report each with `file:line`:

- Errors swallowed or caught too broadly: an empty `catch`, a `catch` that only logs, a catch-all around a whole function
- Resources never cleaned up: listeners, timers, subscriptions, connections; a React `useEffect` that subscribes or starts a timer without returning a cleanup
- Failure modes with no handling: timeout, empty input, `null` / `undefined`, concurrent or repeated calls
- Dependencies that do not exist or do not match the code: check each added package with `npm view <name> name`. Offline, report this check as not run, never as passed
- Claims of "done" with no evidence of a run

## Prove before you report

1. **Try to refute it.** Write down what would make the finding wrong, read the code that decides it, and keep it only if it survives.
2. **Absence claims need two searches.** "No test for X" must survive a second search with different terms.
3. **Presence of a guard needs proof.** Show where that guard's input is written on that path, not only where it is called.
4. **Asymmetry findings are always verified.** "Path A has the check and path B does not" flips with one more read more often than any other claim.
5. **Prove it with a failing test.** Write the smallest test that fails because of the finding, at the layer `test-rules` picks, and run it against the PR head in a throwaway checkout outside the repository. A shell variable does not survive between calls: write the literal temporary path in each one.

   ```bash
   git worktree list                        # note it: it must look the same at the end
   git fetch origin pull/<n>/head           # the PR head may not be local
   mktemp -d                                # prints <tmp>
   git worktree add --detach <tmp> <pr-head-sha>
   # write the test under <tmp>, run it there with the project's runner
   git worktree remove --force <tmp> && git worktree prune
   git worktree list                        # must match the first listing
   ```

   Install dependencies there only if the test needs them, and only from the lockfile.
6. **Label it.** `confirmed`: the test fails on the PR head for the stated reason; quote the test and its failing output. `plausible`: no test could show it (a race, production-only config); say why. Never call a finding `confirmed` without a failing run. A `plausible` blocking finding is still reported, and it still blocks approval.

## Report

1. **Decision:** Approved or Changes Requested. Never approve with an unmet AC.
2. **Blocking:** each with `file:line`, its label and its proof. Say how many were confirmed, plausible and dropped.
3. **Not blocking:** suggestions.
4. **Missing:** ACs not met or not tested.
5. **Evidence gaps:** what you could not check, and why.

## Never

- Merge, approve on GitHub, or resolve someone else's thread.
- Leave a trace: no commits, pushes or files on the PR branch or in the user's checkout. Proof tests live only in the throwaway worktree.

## Next step

If changes are requested, run `/fix-review <pr-number>` in the session that wrote the change.
