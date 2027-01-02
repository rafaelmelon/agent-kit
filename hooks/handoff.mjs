// Session continuity (SPEC.md R11): the working state of a project lives in
// .agent/handoff.md, which is local and never committed, and every new session
// starts from it instead of from a summary of a conversation it never saw.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { projectHome, workspaceContext, workspaceProjects } from "./workspace.mjs";

export const HANDOFF = ".agent/handoff.md";
export const MAX_LINES = 120;
/** Budget for the file, in characters (SPEC R11.2). */
export const MAX_CHARS = 8000;
/** Claude Code caps a hook's context at 10,000 characters; over it, the session only gets a 2,000-character preview. */
export const HOOK_LIMIT = 9900;

/** Keeps the handoff and the project's worktrees out of git in this clone only, through .git/info/exclude. */
export function ensureExcluded(cwd) {
  let top = cwd;
  const git = (...args) => execFileSync("git", args, { cwd: top, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    // From the root: `.claude/worktrees/` is anchored there, so a subfolder would never match it.
    top = git("rev-parse", "--show-toplevel").replace(/\n$/, "");
  } catch {
    return "not-a-repo";
  }
  const exclude = resolve(top, git("rev-parse", "--git-path", "info/exclude").trim());
  const written = existsSync(exclude) ? readFileSync(exclude, "utf8").split("\n") : [];
  const missing = [".agent/", ".claude/worktrees/"].filter((folder) => {
    if (written.includes(folder)) return false; // check-ignore fails when the folder is behind a symbolic link
    try {
      git("check-ignore", "-q", `${folder}x`);
      return false;
    } catch {
      return true;
    }
  });
  if (!missing.length) return "already";
  appendFileSync(exclude, `\n# agent-kit: session handoff and worktrees, local only (SPEC R8.3, R11)\n${missing.join("\n")}\n`);
  return "added";
}

/** The handoff a session in `cwd` uses: the main checkout's when `cwd` is a linked worktree, which will be removed. */
function locate(cwd) {
  const home = projectHome(cwd);
  const path = join(home, HANDOFF);
  if (home === cwd) return { path, name: HANDOFF, note: "" };
  const own = existsSync(join(cwd, HANDOFF)) ? ` This worktree also has its own ${HANDOFF}: move what still matters into that file.` : "";
  return { path, name: path, note: `\n\nThis is a linked worktree: read and write the handoff of the main checkout, ${path}.${own}` };
}

/** The `## <name>` section of the handoff, heading included, or "". */
function section(text, name) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${name}`);
  if (start === -1) return "";
  const next = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return lines.slice(start, next === -1 ? undefined : next).join("\n").trim();
}

const CUT = "\n[cut: read the file for the rest]";
const cutTo = (text, room) => (text.length <= room ? text : `${text.slice(0, Math.max(0, room - CUT.length))}${CUT}`);

/** What a session gets when the handoff does not fit: read the file, plus Next and Resume as far as they fit. */
function shortContext(text, room, compacted, { name, note }) {
  const steps = compacted
    ? `First read ${name} in full, then bring it up to date from the summary above, as a snapshot of at most ${MAX_CHARS} characters, before any other work. `
    : `Read ${name} in full before any other work, resume from it, then rewrite it as a snapshot of at most ${MAX_CHARS} characters. `;
  const head =
    (compacted ? "This conversation was just compacted. " : "") +
    `The handoff from earlier sessions (${name}, SPEC R11) is ${text.length} characters, too long to deliver here. ` +
    `${steps}Never copy it into issues, PRs or commits.${note}`;
  const resume = cutTo(section(text, "Resume"), Math.floor(room / 4));
  const next = cutTo(section(text, "Next"), room - head.length - resume.length - 4);
  return [head, next, resume].filter(Boolean).join("\n\n");
}

/** What the session is told when it starts, within HOOK_LIMIT characters; after a compaction, updating the handoff comes first. */
export function handoffContext(cwd, compacted = false) {
  const place = locate(cwd);
  const { path, name, note } = place;
  if (!existsSync(path)) {
    return `No ${HANDOFF} in this project yet. Create it (SPEC R11) as soon as this session leaves work pending.${note}`;
  }
  const text = readFileSync(path, "utf8").trim();
  const lines = text.split("\n").length;
  const long = lines > MAX_LINES ? `\n\nIt is ${lines} lines, over ${MAX_LINES}: rewrite it down to the current state.` : "";
  const full = `${compacted ? `${AFTER_COMPACT.replace(HANDOFF, () => name)}\n\n` : ""}Handoff from earlier sessions (${name}, SPEC R11). Resume from it, keep it current when a task closes or a decision is made, and never copy it into issues, PRs or commits.${note}${long}\n\n${text}`;
  return full.length <= HOOK_LIMIT ? full : shortContext(text, HOOK_LIMIT, compacted, place);
}

export const AFTER_COMPACT = `This conversation was just compacted. Bring ${HANDOFF} up to date first, from the summary above, before any other work.`;

/** What SessionStart hands over for a source: startup, resume, clear or compact. */
export function sessionContext(cwd, source) {
  const projects = workspaceProjects(cwd);
  return projects ? workspaceContext(cwd, projects, source === "compact") : handoffContext(cwd, source === "compact");
}

/** PreCompact stdout, which steers the compaction summary; empty without a handoff. */
export function compactInstructions(cwd) {
  const workspace = workspaceProjects(cwd);
  const { path, name } = locate(cwd);
  if (!workspace && !existsSync(path)) return "";
  const target = workspace ? `the ${HANDOFF} of the project worked on` : name;
  return [
    `This project keeps its working state in ${target} (SPEC R11), and the session must rewrite it right after this compaction.`,
    "So the summary must keep everything that file needs:",
    "- every decision made in this conversation, with the options rejected and why;",
    "- every open branch, worktree, pull request and issue, with its number or URL and its state;",
    "- what is done, what is in progress, and the next steps in order;",
    "- the first file, command or question to resume from.",
    `End the summary with this line: FIRST ACTION: rewrite ${target} from this summary.`,
  ].join("\n");
}
