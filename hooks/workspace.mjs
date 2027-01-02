// Where a session really is: in a project, in a linked worktree of one, or in a
// workspace folder that only holds projects (SPEC.md R11).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const is = (path, kind) => {
  try {
    return statSync(path)[kind]();
  } catch {
    return false;
  }
};

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** The main checkout when `cwd` is in a linked worktree; otherwise `cwd` itself. */
export function projectHome(cwd) {
  try {
    const [gitDir, commonDir] = git(cwd, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir").split("\n");
    return gitDir !== commonDir && basename(commonDir) === ".git" ? dirname(commonDir) : cwd;
  } catch {
    return cwd;
  }
}

/** The projects a workspace folder holds, or null when `cwd` is not one: it is in git, or has fewer than two. */
export function workspaceProjects(cwd) {
  try {
    git(cwd, "rev-parse", "--git-dir");
    return null;
  } catch {
    // Not in a repository: it may be a workspace.
  }
  try {
    const names = readdirSync(cwd).filter((name) => {
      const dir = join(cwd, name);
      // A linked worktree has a .git file, not a folder, so it is not listed.
      return !name.startsWith(".") && (is(join(dir, ".git"), "isDirectory") || is(join(dir, ".agent", "handoff.md"), "isFile")) && !is(join(dir, ".git"), "isFile");
    });
    return names.length > 1 ? names.sort() : null;
  } catch {
    return null;
  }
}

const MAX_LISTED = 60;

/** What a session in a workspace folder is told instead of a handoff. */
export function workspaceContext(cwd, projects, compacted = false) {
  const listed = projects.slice(0, MAX_LISTED).map((name) => `- ${name}`);
  if (projects.length > MAX_LISTED) listed.push(`- and ${projects.length - MAX_LISTED} more`);
  const lines = [
    "This folder is a workspace: it holds projects and is not one itself, so no handoff was loaded (SPEC R11). Its projects:",
    "",
    ...listed,
    "",
    "When the task belongs to one of them, read that project's .agent/handoff.md first and keep it current. Suggest opening the next session in that project's folder.",
  ];
  if (compacted) lines.unshift("This conversation was just compacted. Bring the handoff of the project you were working on up to date first, from the summary above, before any other work.", "");
  if (existsSync(join(cwd, ".agent", "handoff.md"))) {
    lines.push("", "This folder also has an .agent/handoff.md of its own, which was not loaded. Tell the user: it should move to the project it is about.");
  }
  return lines.join("\n");
}
