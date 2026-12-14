// Builds the changes hooks/guard.mjs judges, straight from git:
// - "staged":   what `git commit` would record (the index against HEAD);
// - "worktree": the working tree and untracked files against HEAD, for
//               `git commit -a`, `git commit <paths>` or `git add ... && git commit`;
// - "range":    `<base>...HEAD`, for CI.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAddedLines } from "./guard.mjs";

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

function gitIn(cwd) {
  return (...args) =>
    execFileSync("git", ["-c", "core.quotePath=false", ...args], {
      cwd,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
}

function tryGit(git, ...args) {
  try {
    return git(...args);
  } catch {
    return null;
  }
}

function resolveBase(git, mode, { base, amend }) {
  if (mode === "range") return git("merge-base", base, "HEAD").trim();
  const ref = amend ? "HEAD^" : "HEAD";
  return tryGit(git, "rev-parse", "--verify", "-q", `${ref}^{commit}`)?.trim() || EMPTY_TREE;
}

function parseNameStatus(output) {
  const parts = output.split("\0").filter((p) => p !== "");
  const entries = [];
  for (let i = 0; i < parts.length; ) {
    const code = parts[i++];
    const status = code[0];
    if (status === "R" || status === "C") {
      const oldPath = parts[i++];
      const path = parts[i++];
      entries.push({ status: status === "C" ? "A" : "R", oldPath, path });
    } else {
      const path = parts[i++];
      entries.push({ status: status === "T" ? "M" : status, oldPath: path, path });
    }
  }
  return entries.filter((e) => ["A", "M", "D", "R"].includes(e.status));
}

function untracked(git, cwd) {
  const paths = git("ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean);
  return paths.map((path) => {
    const text = readFileSync(join(cwd, path), "utf8");
    const added = text.split("\n").map((t, i) => ({ line: i + 1, text: t }));
    return { status: "A", oldPath: path, path, added, before: "", after: text };
  });
}

/**
 * Collects the changes for a mode. `cwd` must be inside a git work tree;
 * anything else throws, and callers treat that as "nothing to check".
 */
export function collectChanges({ cwd, mode = "staged", base = "origin/main", amend = false }) {
  const top = gitIn(cwd)("rev-parse", "--show-toplevel").trim();
  const git = gitIn(top);
  const from = resolveBase(git, mode, { base, amend });
  const range = mode === "range" ? [from, "HEAD"] : mode === "staged" ? ["--cached", from] : [from];
  const common = ["diff", "--no-color", "--no-ext-diff", "-M", ...range];
  const entries = parseNameStatus(git(...common, "--name-status", "-z"));
  const added = parseAddedLines(git(...common, "-U0", "--src-prefix=a/", "--dst-prefix=b/"));
  const show = (spec) => tryGit(git, "show", spec) ?? "";
  const afterOf = (path) => {
    if (mode === "range") return () => show(`HEAD:${path}`);
    if (mode === "staged") return () => show(`:${path}`);
    return () => (existsSync(join(top, path)) ? readFileSync(join(top, path), "utf8") : "");
  };
  const changes = entries.map((e) => ({
    ...e,
    added: added.get(e.path) ?? [],
    before: e.status === "A" || from === EMPTY_TREE ? "" : () => show(`${from}:${e.oldPath}`),
    after: e.status === "D" ? "" : afterOf(e.path),
  }));
  if (mode === "worktree") changes.push(...untracked(git, top));
  return changes;
}

/** The commit messages of a CI range, where Guard-Allow trailers live. */
export function rangeMessage({ cwd, base = "origin/main" }) {
  const git = gitIn(cwd);
  const from = git("merge-base", base, "HEAD").trim();
  return git("log", "--format=%B", `${from}..HEAD`);
}
