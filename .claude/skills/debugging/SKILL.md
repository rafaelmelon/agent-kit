---
name: debugging
description: "Find and fix a bug by method: reproduce it, isolate it, prove the root cause, fix that one cause, and leave a regression test that fails on the unfixed code. Use when something is broken, a test or build fails for an unclear reason, or a fix has already failed once."
---

# Debugging

Use this when something does not work and the cause is not obvious. It makes SPEC.md R8.1 (surgical fixes) and R8.2 (a test that fails on the unfixed code) a sequence you can follow.

## The loop

1. **Reproduce.** Get the failure on demand: the exact command, input, URL or test, and the exact error. Write them down. A bug you cannot reproduce is not yet understood, and any change you make is a guess. If it only happens sometimes, find what varies (data, order, time, environment) before touching code.
2. **Isolate.** Make the failing case smaller until removing anything more makes it pass: fewer inputs, one file, one request, one test. Use `git bisect` or `git log -p` on the failing path when it used to work. Read the real error and the real value, not what you expect them to be.
3. **Find the root cause.** Ask why until the answer is a line of code, a missing check, a wrong assumption or a bad value, not a symptom. State it in one sentence and name the evidence (a log line, a value, a failing assertion). If you cannot, go back to step 2.
4. **Check the pattern.** Look for how the same thing is done correctly elsewhere in the repository, and align with it. One cause, one fix: do not refactor around it.
5. **Write the regression test first.** The smallest test that fails because of the root cause (`test-rules` picks the layer). Run it on the unfixed code and watch it fail for the reason you stated. A test that passes before the fix proves nothing.
6. **Fix.** The smallest change that removes the cause, within about four production files (R8.1). Run the test again, then the project's checks (`check:task`, then `check:fast`; SPEC.md R6.4).
7. **Report.** The reproduction, the root cause, the fix and the test, in plain words. Offer any broader fix as a follow-up issue instead of widening this one.

## When the fix does not work

- **Stop after two failed attempts.** A third guess on the same theory is a sign that the theory is wrong. Go back to step 2 with what the failures showed.
- **Change one thing at a time.** Two changes together hide which one mattered.
- **Do not weaken the check to get green.** No skipped test, no new suppression, no lowered threshold (R8.10). The failure is the information.
- **Say what you could not confirm.** A cause that fits but was not reproduced is a hypothesis; label it as one.

## Never

- Fix a symptom (a retry, a default, a catch that swallows the error) and call it the cause.
- Delete or skip the test that exposes the bug.
- Add logging or debug files to the repository; keep them in the session scratchpad or a temp directory (R8.6).
