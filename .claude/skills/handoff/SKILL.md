---
name: handoff
description: Rewrite the project's session handoff (.agent/handoff.md) from the current state
---

# /handoff

Rewrite `.agent/handoff.md` in the current project so a new session can resume
from it without this conversation (SPEC.md R11).

1. Read the current `.agent/handoff.md`, if there is one. In a linked worktree, use the one in the main checkout (the first path `git worktree list` prints): the worktree will be removed.
2. Rewrite it as a snapshot of now, not a log, in this shape:

   ```markdown
   # Handoff

   ## State
   What is true now: what shipped, what is open (PRs and branches with full URLs).

   ## Next
   1. The next step, small enough to start without asking.
   2. ...

   ## Decisions
   - YYYY-MM-DD: what was settled, in one line. Not to be reopened.
   - YYYY-MM-DD: tried X, rejected because Y. (dead ends, so nobody repeats them)

   ## Resume
   The first file to read, command to run or question to ask.
   ```

3. While rewriting, list the options this session tried and dropped and make
   sure each has a "tried X, rejected because Y" line (SPEC.md R11.6). Ask the
   user if the reason is not clear from the conversation.
4. Keep it under one screen: at most 120 lines and 8,000 characters (`wc -m`).
   A longer file does not reach the next session whole. Drop what is done and no longer
   explains anything; keep decisions while they still constrain the work.
5. Make sure `.agent/` is ignored by git (`git check-ignore .agent/handoff.md`);
   if not, add `.agent/` to `.git/info/exclude`, never to `.gitignore`.
6. Answer with the `## Next` list only. If the task is finished, suggest `/close-task`.
