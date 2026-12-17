// Minimal YAML frontmatter reader for agent and skill files: flat `key: value`
// pairs only, which is all the kit uses. No dependencies.

/** Returns { data, body } or { data: null, body } when there is no frontmatter. */
export function parseFrontmatter(text) {
  const normalized = text.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(normalized);
  if (!match) return { data: null, body: normalized };
  const data = {};
  for (const line of match[1].split("\n")) {
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!pair) continue;
    data[pair[1]] = pair[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return { data, body: normalized.slice(match[0].length) };
}
