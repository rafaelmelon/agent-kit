---
name: deploy
description: "Ship a merged commit to Vercel safely: pre-deploy checklist, a preview first, production only after an explicit confirmation naming the commit, a check that the live site serves that commit, and a post-deploy log check. Use when a change is merged and ready to go live, or when asked to deploy, release or ship."
---

# /deploy

The last step of the cycle, after review: idea → issue → plan → build → validate → review → **deploy** → spec sync. It uses the `vercel` skill for the commands.

Arguments: $ARGUMENTS (optional: the project folder, or the production domain; otherwise the current project and its linked Vercel project)

This is not Claude Code's built-in `/ship` (which commits, pushes and opens a PR). `/deploy` starts after the PR is merged.

## Steps

1. **Checklist.** Report each line as pass or fail, and stop at the first fail:
   - the working tree is clean and on the merged commit of the default branch (`git rev-parse HEAD`: note the SHA);
   - the project's `check:full` (or type check, lint and tests) is green, and CI on that commit is green;
   - any pending database migration is named; applying it is a separate step that needs its own confirmation (SPEC.md R9.7);
   - the project is linked: `vercel whoami`, and the linked project is the one the user means.
2. **Preview first.** If the project does not already build a preview for this commit, run `vercel`, then `vercel inspect <preview-url> --wait`. Report the preview URL and whether it answers. A failed build stops here: read `vercel inspect <url> --logs`, do not retry blindly.
3. **Production, only on an explicit confirmation.** Ask in one line that names the project, the commit SHA and the target, for example: `Deploy <project> at <sha> to production?` Act only on a clear yes to that question. "Go ahead" said earlier, or approval of the plan, is not a yes. Never run `vercel --prod` or `vercel promote` without it (AC-KIT-013).
   - If the project deploys production automatically on a push to the default branch, there is nothing to run: find the deployment of this commit with `vercel list`, wait for it with `vercel inspect <url> --wait`, and go to step 4.
4. **Report the deployment URL,** then confirm what is live. Run `vercel inspect <production-domain> --json`: the domain is an alias, so it describes the deployment that serves traffic now. Read the commit SHA in its git metadata (a key ending in `CommitSha`, for GitHub `githubCommitSha`).
   - **Same SHA as step 1:** confirmed.
   - **A different SHA:** report the mismatch with both SHAs and the deployment that is live. Do not say "shipped". The new deployment may still be building or may have failed; say which if you can tell.
   - **No SHA in the metadata** (a deploy made without git): say you could not confirm which commit is live. Do not say "shipped".
5. **Check the logs.** Run the `prod-logs-check` agent for the production deployment, from the time it went live, and show its report next to the verdict. If it found unique errors, say so before anything else.
6. **Verdict.** Say "shipped" only when step 4 confirmed the SHA. Otherwise say what is true: "deployed, commit not confirmed", "live site still serves <sha>", or "failed at <step>". Give the deployment URL and the log report in every case.

## Never

- Deploy to production, promote a deployment or roll back without a confirmation that names the commit.
- Say "shipped" without confirming that the live site serves the commit.
- Apply a migration, change an environment variable or delete a deployment as part of a deploy. Each is its own request.
- Print environment variable values or open `.env` files (SPEC.md R1.2).
- Retry a failed production deploy in a loop: report the failure and stop.
