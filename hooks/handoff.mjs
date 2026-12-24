// Session continuity (SPEC.md R11): the working state of a project lives in
// .agent/handoff.md, which is local and never committed, and every new session
// starts from it instead of from a summary of a conversation it never saw.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

export const HANDOFF = ".agent/handoff.md";
export const MAX_LINES = 120;
/** Budget for the file, in characters (SPEC R11.2). */
export const MAX_CHARS = 8000;
/** Claude Code caps a hook's context at 10,000 characters; over it, the session only gets a 2,000-character preview. */
export const HOOK_LIMIT = 9900;

/** Keeps .agent/ out of git in this clone only, through .git/info/exclude. */
export function ensureExcluded(cwd) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    git("rev-parse", "--is-inside-work-tree");
  } catch {
    return "not-a-repo";
  }
  try {
    git("check-ignore", "-q", HANDOFF);
    return "already";
  } catch {
    // Not ignored yet: falls through.
  }
  const exclude = resolve(cwd, git("rev-parse", "--git-path", "info/exclude").trim());
  appendFileSync(exclude, "\n# agent-kit: session handoff, local only (SPEC R11)\n.agent/\n");
  return "added";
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
function shortContext(text, room, compacted) {
  const steps = compacted
    ? `First read ${HANDOFF} in full, then bring it up to date from the summary above, as a snapshot of at most ${MAX_CHARS} characters, before any other work. `
    : `Read ${HANDOFF} in full before any other work, resume from it, then rewrite it as a snapshot of at most ${MAX_CHARS} characters. `;
  const head =
    (compacted ? "This conversation was just compacted. " : "") +
    `The handoff from earlier sessions (${HANDOFF}, SPEC R11) is ${text.length} characters, too long to deliver here. ` +
    `${steps}Never copy it into issues, PRs or commits.`;
  const resume = cutTo(section(text, "Resume"), Math.floor(room / 4));
  const next = cutTo(section(text, "Next"), room - head.length - resume.length - 4);
  return [head, next, resume].filter(Boolean).join("\n\n");
}

/** What the session is told when it starts, within HOOK_LIMIT characters; after a compaction, updating the handoff comes first. */
export function handoffContext(cwd, compacted = false) {
  const path = join(cwd, HANDOFF);
  if (!existsSync(path)) {
    return `No ${HANDOFF} in this project yet. Create it (SPEC R11) as soon as this session leaves work pending.`;
  }
  const text = readFileSync(path, "utf8").trim();
  const lines = text.split("\n").length;
  const long = lines > MAX_LINES ? `\n\nIt is ${lines} lines, over ${MAX_LINES}: rewrite it down to the current state.` : "";
  const full = `${compacted ? `${AFTER_COMPACT}\n\n` : ""}Handoff from earlier sessions (${HANDOFF}, SPEC R11). Resume from it, keep it current when a task closes or a decision is made, and never copy it into issues, PRs or commits.${long}\n\n${text}`;
  return full.length <= HOOK_LIMIT ? full : shortContext(text, HOOK_LIMIT, compacted);
}

export const AFTER_COMPACT = `This conversation was just compacted. Bring ${HANDOFF} up to date first, from the summary above, before any other work.`;

/** What SessionStart hands over for a source: startup, resume, clear or compact. */
export const sessionContext = (cwd, source) => handoffContext(cwd, source === "compact");

/** PreCompact stdout, which steers the compaction summary; empty without a handoff. */
export function compactInstructions(cwd) {
  if (!existsSync(join(cwd, HANDOFF))) return "";
  return [
    `This project keeps its working state in ${HANDOFF} (SPEC R11), and the session must rewrite it right after this compaction.`,
    "So the summary must keep everything that file needs:",
    "- every decision made in this conversation, with the options rejected and why;",
    "- every open branch, worktree, pull request and issue, with its number or URL and its state;",
    "- what is done, what is in progress, and the next steps in order;",
    "- the first file, command or question to resume from.",
    `End the summary with this line: FIRST ACTION: rewrite ${HANDOFF} from this summary.`,
  ].join("\n");
}
