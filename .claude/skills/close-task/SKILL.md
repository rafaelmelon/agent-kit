---
name: close-task
description: Close a finished task without losing work. Checks for unsaved work, updates the handoff, then removes the worktree and archives the session once the user confirms. Use when a pull request was merged or closed, when a child session has delivered its result, or when the user says a task is done.
argument-hint: [worktree-path]
---

# /close-task

End a task so that nothing stays open: no forgotten worktree, no idle session (`SPEC.md` R8.4, R11.8).

Arguments: $ARGUMENTS (the text typed after `/close-task`; in a tool that does not fill it in, read them from the message that invoked this skill)

To pause work that goes on later, use `/handoff` instead.

## Steps

1. **Check.** Run this on the task's worktree, or on the project folder when the task had none. `<path-to-agent-kit>` is three folders above this file.

   ```bash
   node <path-to-agent-kit>/scripts/kit.mjs close-check <worktree>
   ```

   - It prints `BLOCKED`: stop. Say what it found and what would clear it. Do not commit, push or discard anything to get past it unless the user asks.
   - An open pull request (`gh pr view <branch>`) also means the task is not finished: say so and stop, unless the user wants to close it anyway.
   - Look for programs still running from the worktree, such as a dev server. Stop only those this session started.
2. **Save the state.** Update `.agent/handoff.md` of the main checkout as `/handoff` describes. If the worktree has an `.agent/` of its own, move what still matters there first.
3. **Ask once.** Name everything that would go, and wait for a yes:
   - the worktree, by its full path, and every ignored file the check listed (they are deleted for good; group them by folder, and look inside a folder before you call it harmless);
   - the local branch, only if the check printed `merged:`;
   - the session, by its title.

   Approval of the plan, or a "go ahead" from before this question, is not a yes.
4. **Remove the worktree,** only after that yes, from the main checkout. Run the check again first: another session may have written there. If it lists anything you did not show in step 3, ask again.

   ```bash
   git -C <main-checkout> worktree remove <worktree>
   git -C <main-checkout> branch -D <branch>   # only if the check printed "merged:"
   ```

   If this session runs inside that worktree, do not remove it from here: where the tool cleans it up when the session is archived, step 5 does it; otherwise give the user the commands.
5. **Archive the session,** only after that yes, if the tool can do it. Otherwise tell the user it can be closed.
6. **Report** in two or three lines: what was removed, what stays and why, and the next step from the handoff.

## A child session

When a session that this one opened has finished, read its result, check it, and put what matters in the handoff. Then run these steps for it. A child never opens more sessions (`SPEC.md` R11.7).

## Never

- Use `git worktree remove --force`, or delete a worktree folder by hand.
- Remove, archive or delete anything before the user answers step 3.
- Delete the remote branch, or merge or close the pull request.
- Touch a worktree or session that belongs to another task.
