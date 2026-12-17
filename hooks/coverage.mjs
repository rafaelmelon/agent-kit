// Coverage thresholds for the commit guard (SPEC.md R8.10). Each threshold is
// named by its key path (`coverageThreshold.global.lines`, or
// `coverageThreshold./src/api/.lines` for a per-path one), so a threshold that
// is added, or moved, is never compared against a different one.

const COVERAGE_KEY = /\b(lines|branches|functions|statements)\b["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)/g;
const CODECOV_KEY = /\b(target)\b["']?\s*:\s*["']?(\d+(?:\.\d+)?)/g;
const YAML = /\.ya?ml$/i;
const YAML_KEY = /^(\s*)(?:-\s+)?(["']?)([^"':#\s][^"':#]*?)\2\s*:/;
const read = (value) => (typeof value === "function" ? value() : value) ?? "";

// Blanks out line and block comments, keeping offsets, so their quotes and braces are not read.
function blankComments(text) {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) {
      const end = text[i + 1] === "/" ? text.indexOf("\n", i) : text.indexOf("*/", i + 2) + 2;
      const stop = end <= 1 || end === -1 ? text.length : end;
      out += text.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop - 1;
    } else out += c;
  }
  return out;
}

/** The enclosing key path at each match offset, for JS and JSON: a stack of keys over `{` and `}`. */
function bracePaths(text, offsets) {
  const paths = new Map();
  const stack = [];
  let token = null;
  let pending = null;
  let next = 0;
  const sorted = [...offsets].sort((a, b) => a - b);
  for (let i = 0; i <= text.length && next < sorted.length; i += 1) {
    while (next < sorted.length && sorted[next] <= i) paths.set(sorted[next++], stack.filter(Boolean).join("."));
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      token = text.slice(i + 1, j);
      i = j;
    } else if (/[\w$]/.test(c ?? "")) {
      let j = i;
      while (j < text.length && /[\w$]/.test(text[j])) j += 1;
      token = text.slice(i, j);
      i = j - 1;
    } else if (c === ":") pending = token;
    else if (c === "{") {
      stack.push(pending);
      pending = null;
    } else if (c === "}") stack.pop();
    else if (c === "," || c === "\n") pending = c === "," ? null : pending;
  }
  return paths;
}

/** The enclosing key path of each line, for YAML: keys by indentation. */
function yamlPaths(lines) {
  const stack = [];
  return lines.map((line) => {
    const match = YAML_KEY.exec(line);
    if (!match) return stack.map((s) => s.key).join(".");
    const indent = match[1].length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const path = stack.map((s) => s.key).join(".");
    stack.push({ indent, key: match[3].trim() });
    return path;
  });
}

/** Threshold values by key path: `path.metric` → [{ key, value, line, text }]. */
export function thresholds(text, path) {
  const content = read(text);
  const regex = /codecov\.ya?ml$/i.test(path) ? CODECOV_KEY : COVERAGE_KEY;
  const lines = content.split("\n");
  const found = [];
  let offset = 0;
  lines.forEach((line, index) => {
    for (const match of line.matchAll(regex)) found.push({ key: match[1], value: match[2], line: index + 1, text: line, at: offset + match.index });
    offset += line.length + 1;
  });
  const enclosing = YAML.test(path) ? yamlPaths(lines) : null;
  const braces = enclosing ? null : bracePaths(blankComments(content), found.map((f) => f.at));
  const map = new Map();
  for (const f of found) {
    const parent = enclosing ? enclosing[f.line - 1] : braces.get(f.at);
    const name = parent ? `${parent}.${f.key}` : f.key;
    if (!map.has(name)) map.set(name, []);
    map.get(name).push(f);
  }
  return map;
}

/** Findings for thresholds that went down or disappeared, paired by key path. */
export function coverageFindings(change) {
  const before = thresholds(change.before, change.path);
  const after = thresholds(change.after, change.path);
  const found = [];
  for (const [name, olds] of before) {
    const news = after.get(name) ?? [];
    olds.forEach((old, i) => {
      const now = news[i];
      if (now && Number(now.value) >= Number(old.value)) return;
      found.push(now
        ? { file: change.path, line: now.line, pattern: "lowered-coverage-threshold", text: now.text, detail: `${old.key} ${old.value} -> ${now.value}` }
        : { file: change.path, line: null, pattern: "lowered-coverage-threshold", detail: `${old.key} ${old.value} removed` });
    });
  }
  return found;
}
