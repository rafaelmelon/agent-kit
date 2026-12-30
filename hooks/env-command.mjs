// Decides whether a shell command reaches a secret env file (SPEC.md R1.2).
// It judges each simple command, so naming the file in a commit message is not
// reading it. When a mention cannot be explained as harmless, it is denied.
// It stops accidents, not a determined bypass: `find -exec`, `rg -uu`, scripts
// and other indirect reads are not seen. It lists file names, never opens one.
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { isSecretEnvPath, isTemplateSuffix } from "./env-guard.mjs";
import { expandBraces, withKnownVariables } from "./env-paths.mjs";
import { commandStart, commitOptions, expandSegments, parseGit } from "./git-command.mjs";

const ENV_TOKEN = /(?:^|[\s"'`=:(<>|&;/])\.env((?:\.[A-Za-z0-9_-]+)*)(?![A-Za-z0-9_])/g;
const SAMPLES = [".env", ".env.local", ".env.production"];
const NAMES_ONLY = new Set(["echo", "printf", "ls"]);
// Commands that treat piped-in names as text; `xargs`, `while read` or a shell could open them.
const TEXT_FILTERS = new Set(["head", "tail", "wc", "cut", "sort", "uniq", "grep", "cat", "tr"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
// Groups, substitutions and `$_`: a name printed or used there can reach any command.
const GROUPED = /[()`]|(?:^|[\s;])(?:\}|fi|done|esac)(?=[\s;|])[^;\n|]*\|(?!\|)/;
const LAST_ARGUMENT = /\$\{?_(?!\w)/;
const MAX_WALK_DEPTH = 3;
const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build"]);

/** How many times a text names a secret env file (templates do not count). */
function mentions(text) {
  return [...text.matchAll(ENV_TOKEN)].filter((m) => !isTemplateSuffix(m[1].slice(1))).length;
}

const countIn = (words) => words.reduce((sum, word) => sum + mentions(word), 0);

/** Empties a commit message given as a quoted heredoc, `-m "$(cat <<'EOF' …)"` or `-F - <<'EOF'`: plain text there. */
function withoutMessageHeredocs(command) {
  const stdin = /(\bgit\s+commit\b[^\n;|&]*?\s(?:-F|--file)[ =]?-\s+<<-?\s*(['"])(\w+)\2[ \t]*)\n[\s\S]*?\n[ \t]*\3(?=[ \t]*(?:\n|$))/g;
  const inline = /(\bgit\s+commit\b[^\n;|&]*?\s-m\s*"\$\(cat <<-?\s*)(['"])(\w+)\2\n([\s\S]*?)\n[ \t]*\3[ \t]*\n?[ \t]*\)"/g;
  return command.replace(stdin, "$1\n$3").replace(inline, (whole, head, quote, word, body) =>
    body.split("\n").some((line) => line.trim() === word) ? whole : `${head}${quote}${word}${quote}\n${word}\n)"`,
  );
}

/** Whether the output of a command reaches one that could open the names it prints. */
function namesTravel(segments, index) {
  let i = index;
  while (segments[i]?.words.pipes) {
    i += 1;
    if (!TEXT_FILTERS.has(segments[i]?.words[0])) return true;
  }
  return false;
}

const baseName = (word) => word?.split("/").pop();

/** Whether a simple command only names the files in its words, without opening them. */
function onlyNames(segments, index, contained) {
  const { words, via } = segments[index];
  const git = parseGit(words);
  if (git?.sub === "commit") return countIn(words) === countIn(commitOptions(git.args).messages);
  if (GREPS.has(baseName(words[commandStart(words)]))) return countIn(words) === countIn(words.filter((w) => w.startsWith("--exclude=")));
  // The printed names could feed another command: `ls .env* | xargs cat`, `cat $(ls .env*)`.
  if (via || !contained || namesTravel(segments, index)) return false;
  if (!NAMES_ONLY.has(words[0]) && git?.sub !== "check-ignore") return false;
  // Any redirect counts, `>&` and zsh's `>!` included; quotes are gone here, so a quoted `>` does too.
  return !words.some((word, i) => mentions(word) && (/[<>][&|!]*$/.test(words[i - 1] ?? "") || /[<>]/.test(word)));
}

/** Every mention must be in a command that only names files; one left over (a heredoc, a comment) is not explained. */
function namesReachSecrets(command, segments) {
  const text = withoutMessageHeredocs(command);
  const parsed = text === command ? segments : expandSegments(text);
  const contained = namesStay(text);
  let explained = 0;
  for (const [index, { words }] of parsed.entries()) {
    const count = countIn(words);
    if (!count) continue;
    if (!onlyNames(parsed, index, contained)) return true;
    explained += count;
  }
  return mentions(text) > explained;
}

function globToRegExp(glob) {
  let source = "";
  let braces = 0;
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    const close = c === "[" ? glob.indexOf("]", i + 2) : -1;
    if (c === "*") source += ".*";
    else if (c === "?") source += ".";
    else if (close !== -1) {
      const set = glob.slice(i + 1, close).replace(/^!/, "^").replace(/\\/g, "\\\\");
      source += `[${set}]`;
      i = close;
    } else if (c === "{" && glob.indexOf("}", i) !== -1) {
      source += "(?:";
      braces += 1;
    } else if (c === "}" && braces) {
      source += ")";
      braces -= 1;
    } else if (c === "," && braces) source += "|";
    else source += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  try {
    return new RegExp(`^${source}$`);
  } catch {
    return null;
  }
}

/** A glob such as `.e*` or `apps/web/.??*` that a shell could expand to a secret env file. */
function globReachesSecrets(word) {
  const base = word.split("/").pop();
  if (!/^[.{[]/.test(base) || !/[*?[{]/.test(base)) return false;
  const pattern = globToRegExp(base);
  return Boolean(pattern) && SAMPLES.some((name) => pattern.test(name));
}

/**
 * Blanks what the shell does not expand (quotes, heredocs, comments), keeping
 * `$(…)` and backticks. One pass, so an apostrophe inside double quotes or a
 * comment does not open a string.
 */
function unquoted(command) {
  return command
    .replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2(?=[ \t]*(?:\n|\)|$))/g, "$3")
    .replace(/\\[\s\S]|'[^']*'|"((?:[^"\\]|\\[\s\S])*)"|(?<=^|[\s;])#[^\n]*/g, (whole, inner) => {
      if (whole[0] === "#") return "";
      return `_${(inner?.replace(/\\[\s\S]/g, "_").match(/\$\([^()]*\)|`[^`]*`/g) ?? []).join(" ")}`;
    });
}

// A plain `( … )` group that ends the command, a `;`, `&&` or `||` hands its output nowhere else.
const PLAIN_GROUP = /(^|[;\n]|&&|\|\|)(\s*)\(([^()`$]*)\)(?=\s*(?:$|[;\n]|&&|\|\|))/g;

/** Whether names printed by `ls` or `echo` stay in their own pipeline. */
const namesStay = (command) => !GROUPED.test(unquoted(command).replace(PLAIN_GROUP, "$1$2$3")) && !LAST_ARGUMENT.test(command);

/** Whether a command sends its output to a file: `>` and `>>`, but not `/dev/null` or a copy of stdout or stderr (`2>&1`); `>&3` may be a file. */
const writesOut = (part) => />/.test(part.replace(/\d*>&[12](?!\d)|(?:\d+|&)?>>?\s*\/dev\/null/g, ""));

function wildcardReachesSecrets(command, segments) {
  const nested = segments.flatMap(({ words, via }, index) => {
    const start = commandStart(words);
    const flag = words.findIndex((w, i) => i > start && /^-[a-z]*c[a-z]*$/.test(w));
    const text = words[start] === "eval" ? words.slice(start + 1).join(" ") : SHELLS.has(words[start]?.split("/").pop()) && flag !== -1 ? (words[flag + 1] ?? "") : null;
    if (text === null) return [];
    // Its names stay in it only when nothing around the call carries its output on: a pipe, a file, `$(…)`.
    const leaves = via || namesTravel(segments, index) || words.some((w) => writesOut(w)) || !namesStay(command);
    return [{ text, leaves }];
  });
  return [{ text: command, leaves: false }, ...nested].some(({ text, leaves }) => {
    const plain = unquoted(text);
    const contained = !leaves && namesStay(text);
    // Commands at even positions, the separators after them at odd ones.
    const parts = plain.split(/(&&|\|\||[;|\n()`])/);
    const head = (i) => parts[i]?.trim().split(/\s+/)[0];
    // A filter that follows may write the names to a file: `ls .e* | cat > list`.
    const travels = (i) => parts[i + 1] === "|" && (!TEXT_FILTERS.has(head(i + 2)) || writesOut(parts[i + 2]) || travels(i + 2));
    return parts.some((part, i) => {
      if (i % 2 || !part.trim().split(/[\s<>]+/).some(globReachesSecrets)) return false;
      return !NAMES_ONLY.has(head(i)) || !contained || travels(i) || writesOut(part);
    });
  });
}

const GREPS = new Set(["grep", "egrep", "fgrep"]);
const GREP_VALUE_SHORT = "efmABCdD";
const matchesAny = (globs, name) => globs.some((glob) => globToRegExp(glob)?.test(name));
/** Whether a recursive grep opens a file, by its name. */
const opens = (grep, name) => (grep.include.length ? matchesAny(grep.include, name) : !matchesAny(grep.exclude, name));

/** Reads a grep call: is it recursive, does it print contents, which paths, and which files it leaves out. */
function readGrep(words) {
  const out = { recursive: false, prints: true, include: [], exclude: [], skipDirs: [], paths: [] };
  let pattern = false;
  for (let i = 1; i < words.length; i += 1) {
    const word = words[i];
    if (word === "--") {
      out.paths.push(...words.slice(i + 1));
      break;
    }
    if (word.startsWith("--")) {
      const [name, inline] = word.split(/=(.*)/s);
      const value = () => inline ?? words[++i] ?? "";
      if (name === "--recursive" || name === "--dereference-recursive") out.recursive = true;
      else if (name === "--files-with-matches" || name === "--files-without-match" || name === "--quiet") out.prints = false;
      else if (name === "--exclude") out.exclude.push(value());
      else if (name === "--include") out.include.push(value());
      else if (name === "--exclude-dir") out.skipDirs.push(value());
      else if (name === "--regexp" || name === "--file") pattern = Boolean(value()) || true;
    } else if (word.startsWith("-") && word.length > 1) {
      for (let j = 1; j < word.length; j += 1) {
        const flag = word[j];
        if (flag === "r" || flag === "R") out.recursive = true;
        if ("lLq".includes(flag)) out.prints = false;
        if (!GREP_VALUE_SHORT.includes(flag)) continue;
        if (flag === "e" || flag === "f") pattern = true;
        if (j === word.length - 1) i += 1;
        break;
      }
    } else out.paths.push(word);
  }
  if (!pattern) out.paths.shift();
  return out;
}

/** Folder entries, or none when it cannot be listed. */
function entriesOf(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Whether a folder holds a secret env file that this grep opens, by name, a few levels down. */
function holdsSecret(dir, grep, depth = 0) {
  const entries = entriesOf(dir);
  if (entries.some((e) => !e.isDirectory() && isSecretEnvPath(e.name) && opens(grep, e.name))) return true;
  if (depth >= MAX_WALK_DEPTH) return false;
  return entries.some((e) => e.isDirectory() && !SKIP_DIRS.has(e.name) && !matchesAny(grep.skipDirs, e.name) && holdsSecret(join(dir, e.name), grep, depth + 1));
}

/** The paths a shell would expand a glob such as `apps/*` to; `**` counts as the whole folder before it. */
function expandPath(path) {
  if (!/[*?[{]/.test(path)) return [path];
  return path.replace(/\*\*.*$/s, "").split("/").reduce((bases, part) => {
    const pattern = /[*?[{]/.test(part) ? globToRegExp(part) : null;
    if (!pattern) return bases.map((base) => `${base}${part}/`);
    return bases.flatMap((base) => entriesOf(base).filter((e) => pattern.test(e.name) && (part[0] === "." || e.name[0] !== ".")).map((e) => `${base}${e.name}/`));
  }, [""]);
}

function grepReachesSecrets(segments, cwd) {
  let dir = cwd;
  const at = (path) => resolve(dir, path.replace(/^~(?=\/|$)/, homedir()));
  for (const { words } of segments) {
    if (words[0] === "cd" && words[1]) dir = at(words[1]);
    const call = words.slice(commandStart(words));
    if (!GREPS.has(baseName(call[0]))) continue;
    const grep = readGrep(call);
    if (!grep.recursive || !grep.prints) continue;
    const paths = grep.paths.filter((p) => !/^\d*[<>]/.test(p) && p !== "/dev/null");
    // A path from `$(…)` reads as "", and is unknown rather than the current folder.
    const lists = (paths.length ? paths.filter(Boolean) : ["."]).map((p) => expandBraces(withKnownVariables(p, dir)));
    // A brace list too long to read in full is denied: part of it could hold the secret.
    if (lists.some((list) => !list.complete)) return true;
    if (lists.flatMap((list) => list.paths).flatMap((p) => expandPath(at(p))).some((p) => holdsSecret(p, grep))) return true;
  }
  return false;
}

/** Why a shell command is denied ("file", "wildcard" or "grep"), or null when it is not. */
export function secretReach(command, cwd = process.cwd()) {
  if (typeof command !== "string") return null;
  const segments = expandSegments(command);
  if (namesReachSecrets(command, segments)) return "file";
  if (wildcardReachesSecrets(command, segments)) return "wildcard";
  return grepReachesSecrets(segments, cwd) ? "grep" : null;
}
