// kit doctor: how ready each project in a workspace folder is for the kit.
// It only lists folders and checks whether files exist. The files it reads are
// package.json (its scripts), .git/config (the origin URL),
// .agent/handoff.md (only its length) and .claude-plugin/plugin.json (to
// recognise agent-kit itself); it never opens secret files (SPEC.md R1.2). A project it cannot read is shown as such.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { MAX_CHARS } from "../../hooks/handoff.mjs";

export const TIERS = ["check:fast", "check:task", "check:full"];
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

/** The scripts in a project's package.json, or null when there is none or it does not parse. */
export function packageScripts(dir) {
  const path = join(dir, "package.json");
  if (!isFile(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")).scripts ?? {};
  } catch {
    return null;
  }
}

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

/** The GitHub repository a project pushes to ("owner/name"), from .git/config, or null. */
export function githubRepo(dir) {
  let config = join(dir, ".git", "config");
  if (isFile(join(dir, ".git"))) {
    // A worktree: .git is a file pointing at its git dir; the config lives in the common dir.
    const gitdir = /gitdir:\s*(.+)/.exec(readFileSync(join(dir, ".git"), "utf8"))?.[1]?.trim();
    config = gitdir ? join(gitdir.replace(/\/worktrees\/[^/]+$/, ""), "config") : config;
  }
  if (!isFile(config)) return null;
  const text = readFileSync(config, "utf8");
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
  const scripts = attempt("package.json", () => packageScripts(dir), null);
  const spec = attempt("spec", () => specLocation(dir), null);
  const row = {
    git: existsSync(join(dir, ".git")),
    agents: isFile(join(dir, "AGENTS.md")),
    claude: isFile(join(dir, "CLAUDE.md")),
    spec,
    handoffAge,
    handoffChars,
    ci: attempt("CI", () => isDir(workflows) && readdirSync(workflows).some((f) => /\.ya?ml$/.test(f)), false),
    tiers: scripts ? TIERS.filter((t) => scripts[t]) : null,
    repo: null,
  };
  if (row.git) row.repo = attempt("git config", () => githubRepo(dir), null);
  const flags = [];
  if (!row.git) flags.push("no git");
  if (!row.agents) flags.push("no AGENTS.md");
  if (problems.length) flags.push(`unreadable: ${problems.join(", ")}`);
  if ((spec === "SPEC.md" && !attempt("plugin.json", () => isAgentKit(dir), false)) || spec === "both") flags.push(`spec should be ${CANONICAL_SPEC}`);
  if (!spec) flags.push("no spec");
  if (handoffAge !== null && handoffAge > staleDays) flags.push(`handoff ${handoffAge} days old`);
  if (handoffChars > MAX_CHARS) flags.push(`handoff ${handoffChars} characters (max ${MAX_CHARS})`);
  if (scripts && row.tiers.length < TIERS.length) flags.push(`missing ${TIERS.filter((t) => !row.tiers.includes(t)).join(", ")}`);
  return { ...row, flags };
}

/** Every visible (not dot-named) direct subfolder of a workspace. */
export function scan(folder, options = {}) {
  return readdirSync(folder, { withFileTypes: true })
    .filter((e) => !e.name.startsWith(".") && (e.isDirectory() || (e.isSymbolicLink() && isDir(join(folder, e.name)))))
    .map((e) => ({ name: e.name, path: join(folder, e.name), ...inspect(join(folder, e.name), options) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const mark = (value) => (value ? "yes" : "-");

/** The rows as an aligned text table. */
export function formatTable(rows) {
  const header = ["project", "git", "AGENTS", "CLAUDE", "spec", "handoff", "CI", "checks", "flags"];
  const body = rows.map((r) => [
    r.name,
    mark(r.git),
    mark(r.agents),
    mark(r.claude),
    r.spec ?? "-",
    r.handoffAge === null ? "-" : `${r.handoffAge}d`,
    mark(r.ci),
    r.tiers === null ? "n/a" : `${r.tiers.length}/${TIERS.length}`,
    r.flags.join("; ") || "ok",
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...body.map((row) => row[i].length)));
  return [header, ...body].map((row) => row.map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i]))).join("  ")).join("\n");
}
