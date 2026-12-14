// Reads a shell command line the way a shell would, well enough to find the
// git commands in it: quotes, compound commands, leading VAR=x, git -C <dir>.
// It reads real words only, so `git commit -m "--no-verify"` is a message.

const SEPARATORS = ["&&", "||", "|&", ";;", ";", "|", "&", "\n", "(", ")"];
const PREFIXES = new Set(["env", "command", "exec", "time", "nohup", "sudo", "then", "do", "else", "elif", "if", "while", "until", "{", "!"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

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
  const segments = [];
  let words = [];
  let word = null;
  const heredocs = [];
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endSegment = () => {
    endWord();
    if (words.length) segments.push(words);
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
        value += command[i] ?? "";
      }
      word = (word ?? "") + value;
    } else if (c === "\\") {
      if (command[i + 1] !== "\n") word = (word ?? "") + (command[i + 1] ?? "");
      i += 1;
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
      endSegment();
      i += separator.length - 1;
      if (separator === "\n" && heredocs.length) i = skipHeredocs(command, i + 1, heredocs.splice(0)) - 1;
    }
  }
  endSegment();
  return segments;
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
  let i = 0;
  while (i < words.length && (ASSIGNMENT.test(words[i]) || PREFIXES.has(words[i]))) i += 1;
  if (words[i]?.split("/").pop() !== "git") return null;
  const dirs = [];
  for (i += 1; i < words.length; i += 1) {
    const w = words[i];
    if (w === "-C") dirs.push(words[++i]);
    else if (w === "-c" || w === "--git-dir" || w === "--work-tree" || w === "--namespace") i += 1;
    else if (!w.startsWith("-")) break;
  }
  if (i >= words.length) return null;
  return { dirs, sub: words[i], args: words.slice(i + 1) };
}

/** Every git call in a command line, with the directory it runs in. */
export function gitCalls(command, cwd = ".") {
  const calls = [];
  let dir = cwd;
  for (const words of splitSegments(String(command ?? ""))) {
    if (words[0] === "cd" && words[1]) {
      dir = joinDir(dir, words[1]);
      continue;
    }
    const call = parseGit(words);
    if (call) calls.push({ ...call, cwd: call.dirs.reduce(joinDir, dir) });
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
const PUSH_VALUE = ["-o", "--push-option", "--repo", "--receive-pack", "--exec"];

function isNoVerify(arg) {
  const name = arg.split("=")[0];
  return name.length >= "--no-veri".length && "--no-verify".startsWith(name);
}

function isVerify(arg) {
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

function pushBypasses(args) {
  let bypass = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--") break;
    if (PUSH_VALUE.includes(arg)) i += 1;
    else if (isNoVerify(arg)) bypass = true;
    else if (isVerify(arg)) bypass = false;
  }
  return bypass;
}

/** True when a git call in the command line skips the repository's git hooks. */
export function bypassesHooks(command) {
  return gitCalls(command).some(({ sub, args }) => {
    if (sub === "commit") return commitOptions(args).noVerify;
    if (sub === "push") return pushBypasses(args);
    return false;
  });
}
