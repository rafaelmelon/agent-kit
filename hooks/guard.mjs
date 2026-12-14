// Commit guard (SPEC.md R8.10): finds the places where a change lowers the
// quality bar instead of fixing the code. Pure rules, no file or git access:
// hooks/guard-diff.mjs builds the changes and this module judges them.
//
// A change is { path, oldPath, status: "A"|"M"|"D"|"R", added: [{ line, text }],
// before, after }, where before and after are file contents (or functions
// returning them, read only when a rule needs them).

const JS_TS = /\.(?:[cm]?[jt]sx?|vue|svelte)$/;
const TEST_FILE = /(?:^|\/)(?:__tests__|tests?|specs?|e2e)\/|\.(?:test|spec|e2e)\.[cm]?[jt]sx?$/;
const SUPPRESSION = /@ts-ignore|@ts-expect-error|@ts-nocheck|eslint-disable/; // guard-allow: pattern definition
const FOCUS_SKIP = /\.(?:skip|only)\b\s*[(.`]|\bx(?:it|describe|test)\s*\(/; // guard-allow: pattern definition
const ASSERTION = /\bexpect(?:\.\w+)?\s*\(|\bassert(?:\.\w+)*\s*\(/g;
const COVERAGE_CONFIG = /(?:^|\/)(?:(?:vitest|vite|jest)\.config\.[cm]?[jt]s|jest\.config\.json|package\.json|\.nycrc(?:\.json|\.ya?ml)?|\.c8rc(?:\.json)?|\.?codecov\.ya?ml)$/;
const COVERAGE_KEY = /\b(lines|branches|functions|statements)\b["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)/g;
const CODECOV_KEY = /\b(target)\b["']?\s*:\s*["']?(\d+(?:\.\d+)?)/g;
const ESLINT_CONFIG = /(?:^|\/)(?:eslint\.config\.[cm]?[jt]s|\.eslintrc(?:\.[cm]?js|\.json|\.ya?ml)?|package\.json)$/;
const ESLINT_RULE = /["']?((?:@[\w-]+\/)?[\w-]+(?:\/[\w-]+)?)["']?\s*:\s*\[?\s*["']?(error|warn|off|[012])(?![\w.-])/g;
const ALLOW = /guard-allow:\s*(.*)$/i;
const NO_COMMENTS = /\.json$/i;
const TRAILER = /^Guard-Allow:\s*(.+?):\s+(.*)$/gim;
export const MIN_REASON = 10;

const HINTS = {
  "type-or-lint-suppression": "Fix the type or lint error instead of silencing it.",
  "skipped-or-focused-test": "Make the test pass instead of skipping it, and never commit a focused test.",
  "deleted-test": "Keep the test, or delete it together with the code it tests.",
  "fewer-assertions": "Keep the assertions; fix the code they check.",
  "lowered-coverage-threshold": "Raise coverage instead of lowering the threshold.",
  "weakened-lint-rule": "Fix the code instead of turning the rule down.",
};

export const isTestFile = (path) => JS_TS.test(path) && TEST_FILE.test(path);
const read = (value) => (typeof value === "function" ? value() : value) ?? "";

function cleanReason(text) {
  return text.replace(/\s*(?:\*\/|-->|\}\})\s*$/, "").trim();
}

/** "ok" with a reason of at least MIN_REASON characters, "short" with one too thin, null without. */
export function lineAllowance(text) {
  const match = ALLOW.exec(text);
  if (!match) return null;
  return cleanReason(match[1]).length >= MIN_REASON ? "ok" : "short";
}

/** Paths a commit message excepts with `Guard-Allow: <path>: <reason>` trailers. */
export function allowedPaths(message) {
  const paths = new Set();
  for (const match of String(message ?? "").matchAll(TRAILER)) {
    if (cleanReason(match[2]).length >= MIN_REASON) paths.add(match[1].trim());
  }
  return paths;
}

/** Reads `git diff -U0` output into the lines each file adds, numbered as in the new file. */
export function parseAddedLines(patch) {
  const files = new Map();
  let current = null;
  let line = 0;
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("diff --git ")) current = null;
    else if (raw.startsWith("+++ ")) {
      const target = raw.slice(4).replace(/\t.*$/, "");
      current = target === "/dev/null" ? null : target.replace(/^b\//, "");
      if (current && !files.has(current)) files.set(current, []);
    } else if (raw.startsWith("@@")) {
      line = Number(/\+(\d+)/.exec(raw)?.[1] ?? 0);
    } else if (current && raw.startsWith("+")) {
      files.get(current).push({ line, text: raw.slice(1) });
      line += 1;
    } else if (current && raw.startsWith(" ")) {
      line += 1;
    }
  }
  return files;
}

function lineFindings(change, pattern, regex) {
  return change.added.filter(({ text }) => regex.test(text)).map(({ line, text }) => ({ file: change.path, line, pattern, text }));
}

function countAssertions(text) {
  return [...read(text).matchAll(ASSERTION)].length;
}

function stem(path) {
  return path.split("/").pop().replace(/\.(?:test|spec|e2e)(?=\.)/, "").replace(/\.[^.]+$/, "");
}

function valuesByKey(text, regex) {
  const map = new Map();
  read(text).split("\n").forEach((content, index) => {
    for (const match of content.matchAll(regex)) {
      if (!map.has(match[1])) map.set(match[1], []);
      map.get(match[1]).push({ value: match[2], line: index + 1, text: content });
    }
  });
  return map;
}

function lineText(change, line) {
  return change.added.find((a) => a.line === line)?.text ?? read(change.after).split("\n")[line - 1] ?? "";
}

function coverageFindings(change) {
  const keys = /codecov\.ya?ml$/.test(change.path) ? CODECOV_KEY : COVERAGE_KEY;
  const before = valuesByKey(change.before, keys);
  const after = valuesByKey(change.after, keys);
  const found = [];
  for (const [key, olds] of before) {
    const news = after.get(key) ?? [];
    olds.forEach((old, i) => {
      const now = news[i];
      if (now && Number(now.value) >= Number(old.value)) return;
      found.push(now
        ? { file: change.path, line: now.line, pattern: "lowered-coverage-threshold", text: now.text, detail: `${key} ${old.value} -> ${now.value}` }
        : { file: change.path, line: null, pattern: "lowered-coverage-threshold", detail: `${key} ${old.value} removed` });
    });
  }
  return found;
}

const SEVERITY = { error: 2, 2: 2, warn: 1, 1: 1, off: 0, 0: 0 };

function eslintFindings(change) {
  const before = valuesByKey(change.before, ESLINT_RULE);
  const after = valuesByKey(change.after, ESLINT_RULE);
  const found = [];
  for (const [rule, olds] of before) {
    const now = after.get(rule)?.at(-1);
    const old = olds.at(-1);
    if (!now || SEVERITY[old.value] !== 2 || SEVERITY[now.value] === 2) continue;
    found.push({ file: change.path, line: now.line, pattern: "weakened-lint-rule", text: lineText(change, now.line), detail: `${rule} ${old.value} -> ${now.value}` });
  }
  return found;
}

function changeFindings(change, deletedStems) {
  const found = [];
  const { path, status } = change;
  if (status === "D") {
    if (isTestFile(path) && !deletedStems.has(stem(path))) found.push({ file: path, line: null, pattern: "deleted-test" });
    return found;
  }
  if (JS_TS.test(path)) found.push(...lineFindings(change, "type-or-lint-suppression", SUPPRESSION));
  if (isTestFile(path)) {
    found.push(...lineFindings(change, "skipped-or-focused-test", FOCUS_SKIP));
    if (status !== "A") {
      const was = countAssertions(change.before);
      const now = countAssertions(change.after);
      if (now < was) found.push({ file: path, line: null, pattern: "fewer-assertions", detail: `${was} -> ${now}` });
    }
  }
  if (status !== "A" && COVERAGE_CONFIG.test(path)) found.push(...coverageFindings(change));
  if (status !== "A" && ESLINT_CONFIG.test(path)) found.push(...eslintFindings(change));
  return found;
}

/**
 * Judges a set of changes. Line findings pass with `guard-allow: <reason>` on
 * the line; file findings, and line findings in JSON files (which cannot hold
 * a comment), pass with a `Guard-Allow: <path>: <reason>` trailer in the
 * commit message.
 */
export function findings(changes, { message = "" } = {}) {
  const deletedStems = new Set(changes.filter((c) => c.status === "D" && !isTestFile(c.path)).map((c) => stem(c.path)));
  const trailers = allowedPaths(message);
  const result = [];
  for (const change of changes) {
    for (const finding of changeFindings(change, deletedStems)) {
      const { text, ...rest } = finding;
      if (finding.line === null) {
        if (!trailers.has(finding.file)) result.push({ ...rest, hint: HINTS[finding.pattern] });
        continue;
      }
      if (NO_COMMENTS.test(finding.file) && trailers.has(finding.file)) continue;
      const allowance = lineAllowance(text ?? "");
      if (allowance === "ok") continue;
      const hint = allowance === "short" ? `guard-allow needs a reason of at least ${MIN_REASON} characters.` : HINTS[finding.pattern];
      result.push({ ...rest, hint });
    }
  }
  return result;
}

/** One line per finding: `file:line [pattern] detail. hint` */
export function formatFindings(list) {
  return list
    .map((f) => `${f.file}${f.line === null ? "" : `:${f.line}`} [${f.pattern}]${f.detail ? ` ${f.detail}.` : ""} ${f.hint}`)
    .join("\n");
}
