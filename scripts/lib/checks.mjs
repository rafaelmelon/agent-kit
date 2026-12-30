// The repository checks behind `npm run validate`. Each check takes a repo view
// { files, read(path), exists(path) } and returns violations
// { file, rule, message, fix }. No file system access of its own, so tests can
// pass any tree.
import { posix } from "node:path";
import { parseFrontmatter } from "./frontmatter.mjs";

export const MAX_LINES = 300;
export const CONTEXT_BUDGET = 12000;
export const SKILL_BUDGET = 8000;
export const MODEL_ALIASES = ["inherit", "sonnet", "opus", "haiku", "fable"];
const CONTEXT_FILES = ["AGENTS.md", "SPEC.md", "CLAUDE.md"];

const isAgent = (file) => /^\.claude\/agents\/[^/]+\.md$/.test(file);
const isSkill = (file) => /^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(file);

function violation(file, rule, message, fix) {
  return { file, rule, message, fix };
}

/** R7.7: every agent is listed in plugin.json, and every listed path exists. */
export function checkPluginAgents(repo) {
  const manifest = ".claude-plugin/plugin.json";
  if (!repo.exists(manifest)) return [];
  let listed;
  try {
    listed = (JSON.parse(repo.read(manifest)).agents ?? []).map((path) => posix.normalize(path));
  } catch (error) {
    return [violation(manifest, "R7.7", `is not valid JSON (${error.message})`, "fix the JSON syntax")];
  }
  const out = [];
  for (const file of repo.files.filter(isAgent)) {
    if (!listed.includes(file)) {
      out.push(violation(file, "R7.7", "is not listed in .claude-plugin/plugin.json", `add "./${file}" to "agents"`));
    }
  }
  for (const path of listed) {
    if (!repo.exists(path)) {
      out.push(violation(manifest, "R7.7", `lists ${path}, which does not exist`, "remove the entry or restore the file"));
    }
  }
  return out;
}

/** R7.7: agents and skills carry name and description; agents a model alias. */
export function checkFrontmatter(repo) {
  const out = [];
  for (const file of repo.files.filter((f) => isAgent(f) || isSkill(f))) {
    const { data } = parseFrontmatter(repo.read(file));
    for (const key of ["name", "description"]) {
      if (!data?.[key]) {
        out.push(violation(file, "R7.7", `has no \`${key}\` in its frontmatter`, `add \`${key}:\` between the leading --- lines; Claude Code ignores the file without it`));
      }
    }
    if (!isAgent(file)) continue;
    const model = data?.model;
    if (!model) {
      out.push(violation(file, "R7.7", "has no `model:` in its frontmatter", "add `model: inherit` or a tier alias such as `model: sonnet`"));
    } else if (!MODEL_ALIASES.includes(model)) {
      out.push(violation(file, "R7.7", `pins \`model: ${model}\``, `use one of: ${MODEL_ALIASES.join(", ")}`));
    }
  }
  return out;
}

function isJson(value) {
  try {
    return Boolean(JSON.parse(value));
  } catch {
    return false;
  }
}

const DOUBLE_QUOTED = /^"(?:[^"\\]|\\.)*"$/;
// What YAML defines after a backslash in double quotes: 0 a b t tab n v f r e space " / \\ N _ L P, xNN, uNNNN, UNNNNNNNN.
const VALID_ESCAPE = /\\(?:[0abt\tnvfre "\/\\N_LP]|x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8})/g;

/** Why a strict YAML parser would reject or cut a one-line frontmatter value, or null. */
export function yamlProblem(value) {
  if (/^"/.test(value) && DOUBLE_QUOTED.test(value)) return value.slice(1, -1).replace(VALID_ESCAPE, "").includes("\\") ? "has an escape that YAML does not define inside double quotes (use single quotes, or double the backslash)" : null;
  if (/^["']/.test(value)) return /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')$/.test(value) ? null : "opens a quote that does not close at its end";
  if (/^\[[\w<][^[\]{}"'#:,]*(?:,\s*[\w<][^[\]{}"'#:,]*)*\]$/.test(value) || isJson(value)) return null;
  if (/^[-?:](?:\s|$)/.test(value)) return `starts with \`${value[0]} \`, which has a meaning in YAML`;
  if (/^[[\]{},&*!|>%@`]/.test(value)) return `starts with \`${value[0]}\`, which has a meaning in YAML`;
  if (/:(?:\s|$)/.test(value)) return "has an unquoted `: `";
  return /(?:^|\s)#/.test(value) ? "has an unquoted `#`, which starts a comment" : null;
}

/** R7.7: frontmatter is valid YAML for every tool, not only for Claude Code's lenient reader. */
export function checkFrontmatterYaml(repo) {
  const out = [];
  for (const file of repo.files.filter((f) => isAgent(f) || isSkill(f) || /^\.cursor\/rules\/[^/]+\.mdc$/.test(f))) {
    const block = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(repo.read(file).replace(/\r\n/g, "\n"))?.[1] ?? "";
    for (const line of block.split("\n")) {
      const [, key, value] = /^([A-Za-z][\w-]*):\s*(.*?)\s*$/.exec(line) ?? [];
      const problem = value && yamlProblem(value);
      if (problem) out.push(violation(file, "R7.7", `\`${key}\` ${problem}`, /escape/.test(problem) ? "put the value in single quotes, or double each backslash" : "put the value in double quotes"));
    }
  }
  return out;
}

/** R1.1: source and config files stay under 300 lines; Markdown is exempt. */
export function checkLineLimits(repo) {
  const out = [];
  for (const file of repo.files) {
    if (/\.md$/i.test(file)) continue;
    const text = repo.read(file);
    if (text.includes("\0")) continue;
    const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    if (lines > MAX_LINES) {
      out.push(violation(file, "R1.1", `has ${lines} lines (max ${MAX_LINES})`, "split it into smaller modules"));
    }
  }
  return out;
}

/** R7.3: workflows live once in .claude/skills/, never as command copies. */
export function checkNoCommandCopies(repo) {
  return repo.files
    .filter((file) => /^\.(cursor|claude)\/commands\//.test(file))
    .map((file) => violation(file, "R7.3", "is a command copy of a workflow", "move it to .claude/skills/<name>/SKILL.md, which Claude Code and Cursor both run as /<name>"));
}

/** R1.6: always-loaded context files and SKILL.md files stay within budget. */
export function checkBudgets(repo) {
  const out = [];
  for (const file of repo.files) {
    const budget = CONTEXT_FILES.includes(file) ? CONTEXT_BUDGET : isSkill(file) ? SKILL_BUDGET : 0;
    if (!budget) continue;
    const bytes = Buffer.byteLength(repo.read(file));
    if (bytes > budget) {
      out.push(violation(file, "R1.6", `is ${bytes} bytes (budget ${budget})`, "move detail to references/<topic>.md next to it and link it"));
    }
  }
  return out;
}

/** Drops fenced code blocks (any indent, closed by a fence as long) and code spans. */
function stripCode(markdown) {
  const kept = [];
  let fence = null;
  for (const line of markdown.split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && !line.trim().slice(marker.length).trim()) fence = null;
      continue;
    }
    if (marker) { fence = marker; continue; }
    kept.push(line);
  }
  return kept.join("\n").replace(/(?<!`)(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, "");
}

/** Relative link targets in a Markdown file, outside code blocks and spans. */
export function relativeLinks(markdown) {
  const out = [];
  const link = /\]\(\s*<?((?:[^()\s<>]|\([^()\s]*\))+)>?(?:\s+"[^"]*")?\s*\)/g;
  for (const match of stripCode(markdown.replace(/\r\n/g, "\n")).matchAll(link)) {
    const target = match[1];
    if (/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target)) continue;
    const path = target.split("#")[0];
    try {
      out.push(decodeURIComponent(path));
    } catch {
      out.push(path);
    }
  }
  return out.filter(Boolean);
}

/** R10.3: every relative Markdown link points at a file or folder in the repository. */
export function checkLinks(repo) {
  const known = new Set([""]);
  for (const file of repo.files) {
    const parts = file.split("/");
    for (let i = 1; i <= parts.length; i++) known.add(parts.slice(0, i).join("/"));
  }
  const out = [];
  for (const file of repo.files.filter((f) => /\.md$/i.test(f))) {
    for (const target of relativeLinks(repo.read(file))) {
      const base = target.startsWith("/") ? "." : posix.dirname(file);
      const resolved = posix.normalize(posix.join(base, target.replace(/^\/+/, ""))).replace(/^\.\/?$/, "").replace(/\/$/, "");
      if (resolved === ".." || resolved.startsWith("../")) {
        out.push(violation(file, "R10.3", `links to ${target}, which is outside the repository`, "link to a file inside the repository, or use a full URL"));
      } else if (!known.has(resolved)) {
        out.push(violation(file, "R10.3", `links to ${target}, which is not in the repository`, "fix the path, commit the target, or remove the link"));
      }
    }
  }
  return out;
}

export const CHECKS = [checkPluginAgents, checkFrontmatter, checkFrontmatterYaml, checkLineLimits, checkNoCommandCopies, checkBudgets, checkLinks];

export function runChecks(repo) {
  return CHECKS.flatMap((check) => check(repo));
}

export function formatViolation({ file, rule, message, fix }) {
  return `${file}: [${rule}] ${message}. Fix: ${fix}`;
}
