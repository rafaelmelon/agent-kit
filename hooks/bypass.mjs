// Finds git calls that skip the repository's git hooks (SPEC.md R8.10):
// --no-verify on commit, push, merge, pull, am and rebase; commit -n and am -n;
// a moved or emptied core.hooksPath; hook-manager switches (HUSKY=0, LEFTHOOK=0, SKIP=…);
// and git aliases that expand to any of these. Nested shells and wrappers are
// read by gitCalls, so `bash -c "git commit -n"` and `sudo git …` count too.
import { commitOptions, gitCalls, isNoVerify, isVerify, splitSegments } from "./git-command.mjs";

const PUSH_VALUE = ["-o", "--push-option", "--repo", "--receive-pack", "--exec"];
const HOOKED = new Set(["commit", "push", "merge", "pull", "am", "rebase", "cherry-pick", "revert"]);
const SWITCHES = { HUSKY: (v) => v === "0", LEFTHOOK: (v) => v === "0" || v === "false", HUSKY_SKIP_HOOKS: (v) => Boolean(v) && v !== "0", SKIP: (v) => Boolean(v) };
const CONFIG_READS = new Set(["--get", "--get-all", "--get-regexp", "--list", "-l", "get", "list", "--show-origin", "--show-scope"]);
const MAX_ALIAS_DEPTH = 5;

// Subcommands git knows; anything else may be an alias.
const BUILTINS = new Set(
  ("add am annotate apply archive bisect blame branch bundle cat-file check-ignore checkout cherry cherry-pick clean clone " +
    "commit commit-tree config count-objects describe diff difftool fetch for-each-ref format-patch fsck gc grep hash-object " +
    "help init log ls-files ls-remote ls-tree maintenance merge merge-base mergetool mv name-rev notes prune pull push " +
    "range-diff read-tree rebase reflog remote repack replace reset restore rev-list rev-parse revert rm shortlog show " +
    "show-ref sparse-checkout stash status submodule switch symbolic-ref tag update-index update-ref var verify-commit " +
    "version whatchanged worktree write-tree lfs").split(" "),
);

function longNoVerify(args) {
  let bypass = false;
  for (const arg of args) {
    if (arg === "--") break;
    if (isNoVerify(arg)) bypass = true;
    else if (isVerify(arg)) bypass = false;
  }
  return bypass;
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

/** `git am -n` is --no-verify; combined short flags such as `-sn` count too. */
function amBypasses(args) {
  return longNoVerify(args) || args.some((a) => /^-[3kscmqn]*n[3kscmqn]*$/.test(a));
}

function hooksPathConfig(pair) {
  return /^core\.hookspath=/i.test(pair);
}

/** `git config … core.hooksPath …` that sets or unsets it, not a read. */
function writesHooksPath(args) {
  const words = args.filter((a) => !a.startsWith("-") || a === "--unset" || a === "--unset-all");
  const key = words.findIndex((a) => /^core\.hookspath$/i.test(a));
  if (key === -1 || args.some((a) => CONFIG_READS.has(a))) return false;
  const action = words.slice(0, key).find((a) => ["set", "unset", "--unset", "--unset-all"].includes(a));
  return Boolean(action) || words.length > key + 1;
}

function aliasFromConfig(config, name) {
  const prefix = `alias.${name}=`.toLowerCase();
  const pair = [...config].reverse().find((p) => p.toLowerCase().startsWith(prefix));
  return pair === undefined ? undefined : pair.slice(prefix.length);
}

/** What makes one git call skip hooks, as a short phrase, or null. */
function callBypass(call, aliasOf, depth) {
  const { sub, args, env, config } = call;
  if (sub === "config" && writesHooksPath(args)) return "`git config core.hooksPath` changes where git looks for hooks";
  if (HOOKED.has(sub)) {
    if (config.some(hooksPathConfig)) return "`git -c core.hooksPath=…` points git away from the hooks";
    for (const [name, isOn] of Object.entries(SWITCHES)) {
      if (env[name] !== undefined && isOn(env[name])) return `\`${name}=${env[name]}\` turns the hook manager off`;
    }
  }
  if (sub === "commit" && commitOptions(args).noVerify) return "`git commit --no-verify` (or `-n`)";
  if (sub === "push" && pushBypasses(args)) return "`git push --no-verify`";
  if (["merge", "pull", "rebase"].includes(sub) && longNoVerify(args)) return `\`git ${sub} --no-verify\``;
  if (sub === "am" && amBypasses(args)) return "`git am --no-verify` (or `-n`)";
  if (BUILTINS.has(sub) || depth >= MAX_ALIAS_DEPTH) return null;
  const alias = aliasFromConfig(config, sub) ?? aliasOf(sub, call.cwd);
  if (!alias) return null;
  if (alias.startsWith("!")) {
    const found = bypassesHooks(alias.slice(1), { aliasOf, cwd: call.cwd, depth: depth + 1 });
    return found && `alias \`${sub}\` runs ${found}`;
  }
  const words = splitSegments(alias)[0] ?? [];
  if (!words.length) return null;
  const found = callBypass({ ...call, sub: words[0], args: [...words.slice(1), ...args] }, aliasOf, depth + 1);
  return found && `alias \`${sub}\` expands to ${found}`;
}

/**
 * A short description of the first git call in the command line that skips
 * the git hooks, or null. `aliasOf(name, cwd)` returns a configured git
 * alias, or undefined; the hook reads it from git config.
 */
export function bypassesHooks(command, { aliasOf = () => undefined, cwd = ".", depth = 0 } = {}) {
  for (const call of gitCalls(command, cwd)) {
    const found = callBypass(call, aliasOf, depth);
    if (found) return call.via ? `${found}, run through ${call.via}` : found;
  }
  return null;
}
