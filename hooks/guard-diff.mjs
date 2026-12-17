// Builds the changes hooks/guard.mjs judges, straight from git:
// - "staged": what `git commit` would record (an index against HEAD). For
//             `git add ... && git commit`, `commit -a` or `commit <paths>`, the
//             index is a temporary copy with those steps replayed on it
//             (simulateIndex), so files the commit leaves out are not judged;
// - "range":  `<base>...HEAD`, for CI.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseAddedLines } from "./guard.mjs";

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

function gitIn(cwd, indexFile) {
  const env = indexFile ? { ...process.env, GIT_INDEX_FILE: indexFile } : process.env;
  return (...args) =>
    execFileSync("git", ["-c", "core.quotePath=false", ...args], {
      cwd,
      env,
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

/** The repository root for a directory; throws outside a work tree. */
export function repoTop(cwd) {
  return gitIn(cwd)("rev-parse", "--show-toplevel").trim();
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

/**
 * Builds the index a commit would record, without touching the real one:
 * copies the index (or starts from HEAD for `commit <paths>`), then replays
 * the staging steps on the copy. Each step is `{ cwd, args }`, a git command
 * that only writes the index. Returns the copy's path.
 */
export function simulateIndex({ cwd, fromHead = false, steps = [] }) {
  const git = gitIn(cwd);
  const top = git("rev-parse", "--show-toplevel").trim();
  const real = git("rev-parse", "--git-path", "index").trim();
  const copy = join(mkdtempSync(join(tmpdir(), "agent-kit-guard-")), "index");
  const sim = gitIn(top, copy);
  if (fromHead) sim("read-tree", tryGit(git, "rev-parse", "--verify", "-q", "HEAD^{commit}")?.trim() || EMPTY_TREE);
  else if (existsSync(isAbsolute(real) ? real : join(cwd, real))) copyFileSync(isAbsolute(real) ? real : join(cwd, real), copy);
  const renames = [];
  for (const step of steps) {
    if (step.move) applyMove(sim, top, step, renames);
    else applyAdd(gitIn(step.cwd, copy), sim, top, step, renames);
  }
  return copy;
}

// The top comes from git with symlinks resolved (/private/var on macOS), so resolve the cwd the same way.
const topPath = (top, cwd, path) => relative(top, resolve(realpathSync(cwd), path)).split(sep).join("/");

/** `git mv <src> <dst>` on the copy: the index entry moves, the content stays. A directory is not replayed. */
function applyMove(sim, top, { cwd, move }, renames) {
  const src = topPath(top, cwd, move.src);
  let dst = topPath(top, cwd, move.dst);
  if (existsSync(join(top, dst)) && statSync(join(top, dst)).isDirectory()) dst = `${dst}/${src.split("/").pop()}`;
  const entry = sim("ls-files", "-s", "--", src).trim();
  if (!entry || entry.includes("\n")) return;
  const [mode, sha] = entry.split(/\s+/);
  sim("update-index", "--add", "--cacheinfo", `${mode},${sha},${dst}`);
  sim("update-index", "--force-remove", "--", src);
  renames.push({ src, dst, mode });
}

/** A staging step on the copy. A moved file does not exist yet, so its new path takes the old file's content. */
function applyAdd(run, sim, top, { cwd, args }, renames) {
  const [sub, ...rest] = args;
  if (sub !== "add" || !renames.length) return void run(...args);
  const isDst = (a) => renames.some((r) => r.dst === topPath(top, cwd, a));
  const everything = rest.some((a) => ["-A", "--all", "-u", "--update"].includes(a));
  const named = rest.filter((a) => !a.startsWith("-")).map((a) => topPath(top, cwd, a));
  // A pathspec names a moved file when it is the new path or a folder above it ("" is the top).
  const covers = (dst) => named.some((p) => p === dst || p === "" || dst.startsWith(`${p.replace(/\/$/, "")}/`));
  const kept = rest.filter((a) => a.startsWith("-") || !isDst(a));
  if (everything || kept.some((a) => !a.startsWith("-"))) run("add", ...kept);
  for (const { src, dst, mode } of renames) {
    if (!everything && !covers(dst)) continue;
    if (existsSync(join(top, src))) {
      const sha = sim("hash-object", "-w", "--", src).trim();
      sim("update-index", "--add", "--cacheinfo", `${mode},${sha},${dst}`);
    }
    sim("update-index", "--force-remove", "--", src);
  }
}

/**
 * Collects the changes for a mode. `cwd` must be inside a git work tree;
 * anything else throws, and callers treat that as "nothing to check".
 */
export function collectChanges({ cwd, mode = "staged", base = "origin/main", amend = false, indexFile, pathspecs = [] }) {
  const top = repoTop(cwd);
  // Pathspecs are relative to cwd; git still prints paths from the top.
  const git = gitIn(pathspecs.length ? cwd : top, indexFile);
  const limit = pathspecs.length ? ["--", ...pathspecs] : [];
  const from = resolveBase(git, mode, { base, amend });
  const range = mode === "range" ? [from, "HEAD"] : ["--cached", from];
  const common = ["diff", "--no-color", "--no-ext-diff", "-M", ...range];
  const entries = parseNameStatus(git(...common, "--name-status", "-z", ...limit));
  const added = parseAddedLines(git(...common, "-U0", "--src-prefix=a/", "--dst-prefix=b/", ...limit));
  const show = (spec) => tryGit(git, "show", spec) ?? "";
  const afterOf = (path) => (mode === "range" ? () => show(`HEAD:${path}`) : () => show(`:${path}`));
  const changes = entries.map((e) => ({
    ...e,
    added: added.get(e.path) ?? [],
    before: e.status === "A" || from === EMPTY_TREE ? "" : () => show(`${from}:${e.oldPath}`),
    after: e.status === "D" ? "" : afterOf(e.path),
  }));
  return changes;
}

/** The commit messages of a CI range, where Guard-Allow trailers live. */
export function rangeMessage({ cwd, base = "origin/main" }) {
  const git = gitIn(cwd);
  const from = git("merge-base", base, "HEAD").trim();
  return git("log", "--format=%B", `${from}..HEAD`);
}
