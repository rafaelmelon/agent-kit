// Path words as a shell would read them before it opens anything: `$PWD`,
// `$HOME` and `{a,b}` lists. It reads text only and never touches the disk.
import { homedir } from "node:os";

// A list that expands to more paths than this is reported as incomplete, never cut: the caller must not read a part of it as the whole.
const MAX_PATHS = 64;

/** `$PWD`, `${PWD}`, `$HOME` and `${HOME}` replaced; any other variable is left as it is (it is unknown to the hook). */
export function withKnownVariables(word, cwd) {
  return word
    .replace(/\$(?:PWD|\{PWD\})(?![A-Za-z0-9_])/g, cwd)
    .replace(/\$(?:HOME|\{HOME\})(?![A-Za-z0-9_])/g, homedir());
}

// Expands one word, counting the paths it makes as it goes, so a long list stops at the cap instead of after it.
function expand(word, state) {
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
        const paths = [];
        for (let n = 0; n < edges.length - 1 && !state.overflow; n += 1) {
          paths.push(...expand(head + word.slice(edges[n] + 1, edges[n + 1]) + tail, state));
        }
        return paths;
      }
    }
  }
  if (state.count >= MAX_PATHS) state.overflow = true;
  else state.count += 1;
  return state.overflow ? [] : [word];
}

/**
 * `{apps/web,src}` becomes `apps/web` and `src`; nested lists too. A word without
 * a list stays as it is. `complete` is false when the list is longer than the cap.
 */
export function expandBraces(word) {
  const state = { count: 0, overflow: false };
  const paths = expand(word, state);
  return { paths, complete: !state.overflow };
}
