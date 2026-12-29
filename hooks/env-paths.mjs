// Path words as a shell would read them before it opens anything: `$PWD`,
// `$HOME` and `{a,b}` lists. It reads text only and never touches the disk.
import { homedir } from "node:os";

// A list that expands past this many paths is cut here, so a hostile string cannot hang the hook.
const MAX_PATHS = 64;

/** `$PWD`, `${PWD}`, `$HOME` and `${HOME}` replaced; any other variable is left as it is (it is unknown to the hook). */
export function withKnownVariables(word, cwd) {
  return word
    .replace(/\$(?:PWD|\{PWD\})(?![A-Za-z0-9_])/g, cwd)
    .replace(/\$(?:HOME|\{HOME\})(?![A-Za-z0-9_])/g, homedir());
}

function expand(word) {
  let depth = 0;
  let open = -1;
  let commas = [];
  for (let i = 0; i < word.length; i += 1) {
    const char = word[i];
    if (char === "\\") i += 1;
    else if (char === "{") {
      if (depth === 0) {
        open = i;
        commas = [];
      }
      depth += 1;
    } else if (char === "," && depth === 1) commas.push(i);
    else if (char === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && commas.length) {
        const edges = [open, ...commas, i];
        const head = word.slice(0, open);
        const tail = word.slice(i + 1);
        return edges.slice(0, -1).flatMap((from, n) => expand(head + word.slice(from + 1, edges[n + 1]) + tail));
      }
    }
  }
  return [word];
}

/** `{apps/web,src}` becomes `apps/web` and `src`; nested lists too. A word without a list stays as it is. */
export const expandBraces = (word) => expand(word).slice(0, MAX_PATHS);
