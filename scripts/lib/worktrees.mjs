// Linked git worktrees: list them, tell which ones a merged pull request left
// behind, and check that one can be removed without losing work (SPEC.md R8.4,
// R11.8). Everything here is read-only. `git worktree remove` refuses untracked
// files but deletes ignored ones in silence, so the check lists those.
import { execFileSync } from "node:child_process";
import { dirname } from "node:path";

const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30_000, maxBuffer: 64 * 1024 * 1024 });

/** Runs `gh` and returns its JSON output. Throws when gh fails or prints something else. */
export function gh(args) {
  const out = execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 });
  return JSON.parse(out);
}

/** The linked worktrees of the repository in `dir`, without its main checkout: [{ path, head, branch }]. */
export function linkedWorktrees(dir) {
  const blocks = git(dir, "worktree", "list", "--porcelain").trim().split("\n\n");
  const worktrees = blocks.slice(1).map((block) => {
    const field = (name) => new RegExp(`^${name} (.+)$`, "m").exec(block)?.[1] ?? null;
    return { path: field("worktree"), head: field("HEAD"), branch: field("branch")?.replace("refs/heads/", "") ?? null };
  });
  return worktrees.sort((a, b) => (a.path < b.path ? -1 : 1)); // git's own order is not stable
}

/** The merged pull request whose last commit is exactly `head`, or null. Works for squash merges. Throws when gh fails. */
export function mergedPr(repo, { branch, head }, run = gh) {
  if (!repo || !branch) return null;
  const prs = run(["pr", "list", "--repo", repo, "--state", "merged", "--head", branch, "--limit", "50", "--json", "number,url,headRefOid"]);
  return prs.find((pr) => pr.headRefOid === head) ?? null;
}

/** What removing the worktree at `dir` would lose. Any doubt is a blocker. */
export function closeCheck(dir, { repo = null, findMerged = mergedPr } = {}) {
  const path = git(dir, "rev-parse", "--show-toplevel").trim();
  const [gitDir, commonDir] = git(path, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir").trim().split("\n");
  const head = git(path, "rev-parse", "HEAD").trim();
  const branch = git(path, "branch", "--show-current").trim() || null;
  const blockers = [];

  // The flag wins over a status.showUntrackedFiles=no in the user's config.
  const status = git(path, "status", "--porcelain", "--no-renames", "--ignored", "--untracked-files=normal", "-z").split("\0").filter(Boolean);
  const ignored = status.filter((line) => line.startsWith("!! ")).map((line) => line.slice(3));
  const changed = status.filter((line) => !line.startsWith("!! ")).map((line) => line.slice(3));
  if (changed.length) blockers.push(`uncommitted changes: ${changed.join(", ")}`);

  // git shows a worktree inside this one as one ignored folder, and would delete it too.
  const linked = gitDir !== commonDir;
  const inside = linked ? linkedWorktrees(path).filter((other) => other.path.startsWith(`${path}/`)) : [];
  if (inside.length) blockers.push(`other worktrees inside it: ${inside.map((other) => other.path).join(", ")}`);

  let merged = null;
  let lookupFailed = false;
  try {
    merged = findMerged(repo, { branch, head });
  } catch {
    lookupFailed = true;
  }
  const local = Number(git(path, "rev-list", "--count", "HEAD", "--not", "--remotes").trim());
  if (local && !merged) {
    const doubt = lookupFailed ? "; GitHub could not be read, so a merge cannot be ruled out" : "";
    blockers.push(`${local} commit(s) neither on a remote nor in a merged pull request${doubt}`);
  }
  return { path, main: dirname(commonDir), linked, branch, head, merged, blockers, ignored };
}

/** The check as text. */
export function formatCloseCheck(check) {
  const lines = [`${check.path} (${check.branch ?? "detached HEAD"})`];
  lines.push(...check.blockers.map((blocker) => `BLOCKED: ${blocker}`));
  if (check.merged) lines.push(`merged: ${check.merged.url}`);
  if (!check.linked) lines.push("This is the main checkout: there is no worktree to remove.");
  else if (check.ignored.length) {
    lines.push("Ignored files that would be deleted with the worktree:", ...check.ignored.map((file) => `  ${file}`));
  } else lines.push("No ignored files.");
  if (check.linked && !check.blockers.length) {
    lines.push("Nothing blocks the removal. Show the list above to the user and ask first.");
  }
  return lines.join("\n");
}
