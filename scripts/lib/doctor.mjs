// kit doctor: how ready each project in a workspace folder is for the kit.
// It lists folders, checks whether files exist, and asks git for the linked
// worktrees of each project. The files it reads are .git/config (the remotes),
// .agent/handoff.md (only its length) and .claude-plugin/plugin.json (to
// recognise agent-kit itself); it never opens secret files (SPEC.md R1.2). A project it cannot read is shown as such.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { MAX_CHARS } from "../../hooks/handoff.mjs";
import { linkedWorktrees } from "./worktrees.mjs";

export const CANONICAL_SPEC = "docs/SPEC.md";
const DAY = 24 * 60 * 60 * 1000;

const isFile = (path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const isDir = (path) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** agent-kit itself: its root SPEC.md is the rule set, not a project spec (R2.6). */
function isAgentKit(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, ".claude-plugin", "plugin.json"), "utf8")).name === "agent-kit";
  } catch {
    return false;
  }
}

/** Where the project keeps its spec: docs/SPEC.md (canonical), SPEC.md, both, or null. */
export function specLocation(dir) {
  const canonical = isFile(join(dir, CANONICAL_SPEC));
  const root = isFile(join(dir, "SPEC.md"));
  if (canonical && root) return "both";
  if (canonical) return CANONICAL_SPEC;
  return root ? "SPEC.md" : null;
}

const WORKTREE = /\/worktrees\/[^/]+$/;

/** Where the project's git data is: its .git folder, or what its .git file points at (a worktree or a separate git dir). */
function gitDir(dir) {
  if (!isFile(join(dir, ".git"))) return join(dir, ".git");
  const target = /gitdir:\s*(.+)/.exec(readFileSync(join(dir, ".git"), "utf8"))?.[1]?.trim();
  return resolve(dir, target ?? ".git");
}

/** The common git dir of the repository a linked worktree belongs to, or null for anything else. */
function worktreeOwner(dir) {
  const target = gitDir(dir);
  return WORKTREE.test(target) ? target.replace(WORKTREE, "") : null;
}

/** The text of the repository's git config, or null. */
function gitConfig(dir) {
  const config = join(gitDir(dir).replace(WORKTREE, ""), "config");
  return isFile(config) ? readFileSync(config, "utf8") : null;
}

/** The GitHub repository a project pushes to ("owner/name"), from .git/config, or null. */
export function githubRepo(dir) {
  const text = gitConfig(dir);
  if (text === null) return null;
  const origin = /\[remote "origin"\][^[]*?url\s*=\s*(\S+)/.exec(text)?.[1];
  const match = origin && /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/.exec(origin);
  return match ? `${match[1]}/${match[2]}` : null;
}

/** One project's readiness. */
export function inspect(dir, { now = Date.now(), staleDays = 14 } = {}) {
  const problems = [];
  // One unreadable file must not hide the rest of the table: note it and go on.
  const attempt = (what, read, fallback) => {
    try {
      return read();
    } catch {
      problems.push(what);
      return fallback;
    }
  };
  const handoff = join(dir, ".agent", "handoff.md");
  const handoffAge = attempt("handoff", () => (isFile(handoff) ? Math.floor((now - statSync(handoff).mtimeMs) / DAY) : null), null);
  const handoffChars = attempt("handoff", () => (isFile(handoff) ? readFileSync(handoff, "utf8").trim().length : null), null);
  const workflows = join(dir, ".github", "workflows");
  const spec = attempt("spec", () => specLocation(dir), null);
  const row = {
    git: existsSync(join(dir, ".git")),
    agents: isFile(join(dir, "AGENTS.md")),
    claude: isFile(join(dir, "CLAUDE.md")),
    spec,
    handoffAge,
    handoffChars,
    ci: attempt("CI", () => isDir(workflows) && readdirSync(workflows).some((f) => /\.ya?ml$/.test(f)), false),
    repo: null,
    noRemote: false,
    worktrees: [],
  };
  const owner = row.git ? attempt(".git", () => worktreeOwner(dir), null) : null;
  if (row.git) {
    row.repo = attempt("git config", () => githubRepo(dir), null);
    row.noRemote = attempt("git config", () => /^\s*\[remote "/m.test(gitConfig(dir) ?? '[remote "unknown"]') === false, false);
    if (!owner) row.worktrees = attempt("worktrees", () => linkedWorktrees(dir), []);
  }
  const flags = [];
  if (owner) flags.push(`worktree of ${dirname(owner)}`);
  if (!row.git) flags.push("no git");
  if (row.noRemote) flags.push("no remote");
  if (!row.agents) flags.push("no AGENTS.md");
  if (problems.length) flags.push(`unreadable: ${problems.join(", ")}`);
  if ((spec === "SPEC.md" && !attempt("plugin.json", () => isAgentKit(dir), false)) || spec === "both") flags.push(`spec should be ${CANONICAL_SPEC}`);
  if (!spec) flags.push("no spec");
  if (handoffAge !== null && handoffAge > staleDays) flags.push(`handoff ${handoffAge} days old`);
  if (handoffChars > MAX_CHARS) flags.push(`handoff ${handoffChars} characters (max ${MAX_CHARS})`);
  return { ...row, flags };
}

/** True when `dir` is a linked worktree of a project that is itself in `folder`, and so is listed under it. */
function belongsToSibling(dir, folder) {
  try {
    const owner = worktreeOwner(dir);
    if (owner === null || basename(owner) !== ".git") return false;
    const project = dirname(realpathSync(owner));
    return dirname(project) === realpathSync(folder) && !basename(project).startsWith(".");
  } catch {
    return false; // its repository was moved or deleted: keep the row, so it is not hidden
  }
}

/** Every visible (not dot-named) direct subfolder of a workspace, with linked worktrees under their project. */
export function scan(folder, options = {}) {
  return readdirSync(folder, { withFileTypes: true })
    .filter((e) => !e.name.startsWith(".") && (e.isDirectory() || (e.isSymbolicLink() && isDir(join(folder, e.name)))))
    .filter((e) => !belongsToSibling(join(folder, e.name), folder))
    .map((e) => ({ name: e.name, path: join(folder, e.name), ...inspect(join(folder, e.name), options) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const mark = (value) => (value ? "yes" : "-");

/** The rows as an aligned text table. */
export function formatTable(rows) {
  const header = ["project", "git", "AGENTS", "CLAUDE", "spec", "handoff", "CI", "flags"];
  const body = rows.map((r) => [
    r.name,
    mark(r.git),
    mark(r.agents),
    mark(r.claude),
    r.spec ?? "-",
    r.handoffAge === null ? "-" : `${r.handoffAge}d`,
    mark(r.ci),
    r.flags.join("; ") || "ok",
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...body.map((row) => row[i].length)));
  const table = [header, ...body].map((row) => row.map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i]))).join("  "));
  const copies = rows.flatMap((r) => r.worktrees.map((w) => `  ${r.name}: ${relative(realpathSync(dirname(r.path)), w.path)} (${w.branch ?? "detached"})`));
  return [...table, ...(copies.length ? ["", "worktrees:", ...copies] : [])].join("\n");
}
