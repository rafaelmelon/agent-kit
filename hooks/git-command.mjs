// Reads a shell command line the way a shell would, well enough to find the
// git commands in it: quotes, compound commands, leading VAR=x, git -C <dir>,
// wrappers such as sudo, and nested shells (`bash -c`, eval, $(...), backticks).
// It reads real words only, so `git commit -m "--no-verify"` is a message.

const SEPARATORS = ["&&", "||", "|&", ";;", ";", "|", "&", "\n", "(", ")"];
const PREFIXES = new Set(["env", "command", "exec", "time", "nohup", "sudo", "then", "do", "else", "elif", "if", "while", "until", "{", "!"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const WRAPPER_VALUES = {
  sudo: new Set(["-u", "-g", "-h", "-p", "-C", "-U", "-r", "-t", "-D", "-R", "-T", "--user", "--group", "--host", "--prompt"]),
  env: new Set(["-u", "-C", "--unset", "--chdir"]),
};
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
const MAX_DEPTH = 4;

/** Reads a command substitution from `start` (just after `$(`) to its closing `)`. */
function readSubstitution(command, start) {
  let depth = 1;
  let quote = null;
  for (let i = start; i < command.length; i += 1) {
    const c = command[i];
    if (quote) {
      if (c === "\\" && quote === '"') i += 1;
      else if (c === quote) quote = null;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "\\") i += 1;
    else if (c === "(") depth += 1;
    else if (c === ")" && (depth -= 1) === 0) return { inner: command.slice(start, i), end: i };
  }
  return { inner: command.slice(start), end: command.length };
}

/** Reads a backtick substitution from `start` (just after the opening backtick). */
function readBackticks(command, start) {
  let i = start;
  while (i < command.length && command[i] !== "`") i += command[i] === "\\" ? 2 : 1;
  return { inner: command.slice(start, i), end: Math.min(i, command.length) };
}

function readHeredocDelimiter(command, start) {
  let i = start;
  if (command[i] === "-") i += 1;
  while (command[i] === " " || command[i] === "\t") i += 1;
  let word = "";
  while (i < command.length && !/[\s;&|<>()]/.test(command[i])) {
    if (command[i] !== "'" && command[i] !== '"') word += command[i];
    i += 1;
  }
  return { word, end: i };
}

/** Splits a command line into simple commands, each a list of words. */
export function splitSegments(command) {
  return scan(command).segments;
}

/** Splits a command line, and collects the command substitutions a shell would run. */
function scan(command) {
  const segments = [];
  const substitutions = [];
  let words = [];
  let word = null;
  const heredocs = [];
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endSegment = (separator) => {
    endWord();
    // `pipes`, not enumerable so a segment still compares as its words: the output feeds the next command.
    if (words.length) segments.push(Object.defineProperty(words, "pipes", { value: separator === "|" || separator === "|&" }));
    words = [];
  };
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (c === "'") {
      const close = command.indexOf("'", i + 1);
      const end = close === -1 ? command.length : close;
      word = (word ?? "") + command.slice(i + 1, end);
      i = end;
    } else if (c === '"') {
      let value = "";
      for (i += 1; i < command.length && command[i] !== '"'; i += 1) {
        if (command[i] === "\\" && '"\\$`'.includes(command[i + 1] ?? "")) i += 1;
        else if (command[i] === "$" && command[i + 1] === "(" && command[i + 2] !== "(") {
          const sub = readSubstitution(command, i + 2);
          substitutions.push(sub.inner);
          i = sub.end;
          continue;
        } else if (command[i] === "`") {
          const sub = readBackticks(command, i + 1);
          substitutions.push(sub.inner);
          i = sub.end;
          continue;
        }
        value += command[i] ?? "";
      }
      word = (word ?? "") + value;
    } else if (c === "\\") {
      if (command[i + 1] !== "\n") word = (word ?? "") + (command[i + 1] ?? "");
      i += 1;
    } else if (c === "$" && command[i + 1] === "(" && command[i + 2] !== "(") {
      const sub = readSubstitution(command, i + 2);
      substitutions.push(sub.inner);
      word = word ?? "";
      i = sub.end;
    } else if (c === "`") {
      const sub = readBackticks(command, i + 1);
      substitutions.push(sub.inner);
      word = word ?? "";
      i = sub.end;
    } else if (c === "#" && word === null) {
      while (i + 1 < command.length && command[i + 1] !== "\n") i += 1;
    } else if (c === "<" && command[i + 1] === "<" && command[i + 2] !== "<") {
      endWord();
      const { word: delimiter, end } = readHeredocDelimiter(command, i + 2);
      if (delimiter) heredocs.push(delimiter);
      i = end - 1;
    } else if (c === "&" && (command[i + 1] === ">" || /[<>]$/.test(word ?? ""))) {
      word = (word ?? "") + c;
    } else if (c === " " || c === "\t") {
      endWord();
    } else {
      const separator = SEPARATORS.find((s) => command.startsWith(s, i));
      if (!separator) {
        word = (word ?? "") + c;
        continue;
      }
      endSegment(separator);
      i += separator.length - 1;
      if (separator === "\n" && heredocs.length) i = skipHeredocs(command, i + 1, heredocs.splice(0)) - 1;
    }
  }
  endSegment();
  return { segments, substitutions };
}

const assignmentsOf = (words) => Object.fromEntries(words.filter((w) => ASSIGNMENT.test(w)).map((w) => w.split(/=(.*)/s).slice(0, 2)));

/** Index of the first word after leading assignments and wrappers, with their options. */
export function commandStart(words) {
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    if (ASSIGNMENT.test(w)) i += 1;
    else if (PREFIXES.has(w)) {
      const values = WRAPPER_VALUES[w];
      for (i += 1; i < words.length && words[i].startsWith("-") && words[i] !== "-"; i += 1) {
        if (values?.has(words[i])) i += 1;
      }
    } else break;
  }
  return i;
}

/**
 * Every simple command a shell would run for a command line, nested shells
 * included: `bash -c '…'`, `eval …`, `$(…)` and backticks. Each comes with
 * `via`, how it was reached, for messages, and `env`, the assignments placed
 * before the shell or eval that ran it (`HUSKY=0 bash -c '…'`).
 */
export function expandSegments(command, depth = 0, via = null, env = {}) {
  if (depth > MAX_DEPTH) return [];
  const { segments, substitutions } = scan(String(command ?? ""));
  const out = [];
  for (const inner of substitutions) out.push(...expandSegments(inner, depth + 1, via ?? "a command substitution", env));
  for (const words of segments) {
    out.push({ words, via, env });
    const i = commandStart(words);
    const head = words[i]?.split("/").pop();
    const inner = { ...env, ...assignmentsOf(words.slice(0, i)) };
    if (SHELLS.has(head)) {
      const flag = words.findIndex((w, j) => j > i && /^-[a-z]*c[a-z]*$/.test(w));
      if (flag !== -1 && words[flag + 1] !== undefined) out.push(...expandSegments(words[flag + 1], depth + 1, via ?? `${head} -c`, inner));
    } else if (head === "eval") {
      out.push(...expandSegments(words.slice(i + 1).join(" "), depth + 1, via ?? "eval", inner));
    }
  }
  return out;
}

function skipHeredocs(command, start, delimiters) {
  let i = start;
  for (const delimiter of delimiters) {
    while (i < command.length) {
      const next = command.indexOf("\n", i);
      const end = next === -1 ? command.length : next;
      const line = command.slice(i, end).trim();
      i = end + 1;
      if (line === delimiter) break;
    }
  }
  return Math.min(i, command.length);
}

/** Reads one simple command as a git call: global options, subcommand, its arguments. */
export function parseGit(words) {
  const start = commandStart(words);
  if (words[start]?.split("/").pop() !== "git") return null;
  const env = assignmentsOf(words.slice(0, start));
  const dirs = [];
  const config = [];
  let i = start + 1;
  for (; i < words.length; i += 1) {
    const w = words[i];
    if (w === "-C") dirs.push(words[++i]);
    else if (w === "-c") config.push(words[++i] ?? "");
    else if (w.startsWith("-c") && w.includes("=")) config.push(w.slice(2));
    else if (w === "--git-dir" || w === "--work-tree" || w === "--namespace") i += 1;
    else if (!w.startsWith("-")) break;
  }
  if (i >= words.length) return null;
  return { dirs, sub: words[i], args: words.slice(i + 1), env, config };
}

/** Every git call in a command line, with the directory it runs in. */
export function gitCalls(command, cwd = ".") {
  const calls = [];
  let dir = cwd;
  const exported = {};
  for (const { words, via, env } of expandSegments(command)) {
    if (words[0] === "cd" && words[1]) {
      dir = joinDir(dir, words[1]);
      continue;
    }
    const assignments = words[0] === "export" ? words.slice(1) : words;
    if (assignments.length && assignments.every((w) => ASSIGNMENT.test(w))) {
      for (const w of assignments) exported[w.split("=")[0]] = w.split(/=(.*)/s)[1];
      continue;
    }
    const call = parseGit(words);
    if (call) calls.push({ ...call, env: { ...exported, ...env, ...call.env }, via, cwd: call.dirs.reduce(joinDir, dir) });
  }
  return calls;
}

function joinDir(base, dir) {
  if (!dir) return base;
  if (dir.startsWith("/")) return dir;
  return `${base.replace(/\/$/, "")}/${dir}`;
}

const COMMIT_VALUE_SHORT = "mFcCt";
const COMMIT_OPTIONAL_SHORT = "uS";
const COMMIT_VALUE_LONG = ["--message", "--file", "--author", "--date", "--template", "--reuse-message", "--reedit-message", "--fixup", "--squash", "--trailer", "--cleanup", "--pathspec-from-file"];
export function isNoVerify(arg) {
  const name = arg.split("=")[0];
  return name.length >= "--no-veri".length && "--no-verify".startsWith(name);
}

export function isVerify(arg) {
  return arg.length >= "--veri".length && "--verify".startsWith(arg);
}

/** Reads `git commit` arguments: flags that matter to the hooks, and the message when given inline. */
export function commitOptions(args) {
  const out = { noVerify: false, all: false, include: false, amend: false, paths: false, pathspecs: [], messages: [], messageFile: false };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--") {
      out.pathspecs.push(...args.slice(i + 1));
      out.paths = out.pathspecs.length > 0;
      break;
    }
    if (arg.startsWith("--")) {
      const [name, inline] = arg.split(/=(.*)/s);
      if (isNoVerify(arg)) out.noVerify = true;
      else if (isVerify(name)) out.noVerify = false;
      else if (name === "--all") out.all = true;
      else if (name === "--include") out.include = true;
      else if (name === "--amend") out.amend = true;
      const takesValue = COMMIT_VALUE_LONG.some((long) => name.length > 4 && long.startsWith(name));
      if (!takesValue) continue;
      const value = inline ?? args[++i] ?? "";
      if ("--message".startsWith(name)) out.messages.push(value);
      if ("--file".startsWith(name) || ("--reuse-message".startsWith(name) && name.length > 3)) out.messageFile = true;
    } else if (arg.startsWith("-") && arg.length > 1) {
      for (let j = 1; j < arg.length; j += 1) {
        const flag = arg[j];
        if (flag === "n") out.noVerify = true;
        if (flag === "a") out.all = true;
        if (flag === "i") out.include = true;
        if (COMMIT_OPTIONAL_SHORT.includes(flag)) break;
        if (!COMMIT_VALUE_SHORT.includes(flag)) continue;
        const value = j + 1 < arg.length ? arg.slice(j + 1) : (args[++i] ?? "");
        if (flag === "m") out.messages.push(value);
        if (flag === "F" || flag === "C" || flag === "c") out.messageFile = true;
        break;
      }
    } else {
      out.paths = true;
      out.pathspecs.push(arg);
    }
  }
  return out;
}
