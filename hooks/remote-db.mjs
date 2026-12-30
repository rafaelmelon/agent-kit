// Finds Supabase CLI calls that can write to a remote database (SPEC.md R9.7),
// so the hook can ask the user first. Nested shells are read by expandSegments,
// so `bash -c "supabase db push"` counts too. A call hidden in an npm script or
// a script file, and a direct `psql`, are not seen.
import { commandStart, expandSegments } from "./git-command.mjs";

const VALUE_FLAGS = new Set(["--workdir", "--profile", "--network-id", "--output", "-o", "--output-format", "--log-level", "--dns-resolver", "--agent", "--db-url", "--project-ref", "--password", "-p", "--file", "-f", "--version", "--last", "--status", "--timestamp", "-t", "--remote-label"]);
// Package runners, env loaders and wrappers that run the CLI named somewhere after them.
const LAUNCHERS = new Set(["npx", "pnpx", "bunx", "npm", "pnpm", "yarn", "bun", "dotenv", "dotenvx", "doppler", "op", "infisical", "timeout", "nice", "caffeinate", "xargs"]);
// These have no local form. `pull` also records the pulled migration remotely.
const REMOTE_ONLY = new Set(["backups restore", "pull"]);
// Remote unless told otherwise. CLI 3 made them local by default, but the hook cannot tell which version runs.
// `db remote commit` is the old name of `db pull`; that it records the migration remotely too is likely, not confirmed.
const REMOTE_BY_DEFAULT = new Set(["db push", "db pull", "db remote commit", "migration repair"]);
// Local unless --linked, --remote, --project-ref or --db-url says otherwise.
const LOCAL_BY_DEFAULT = new Set(["db reset", "db query", "migration up", "migration down", "migration squash", "seed buckets"]);
const LOCAL_URL = /^[a-z]+:\/\/(?:[^@/]*@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i;

// Package manager subcommands that only manage packages: `npm install supabase pull` is not a CLI call.
// Only as the first argument: after an option, `--prefix install` would hide a real call.
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const PACKAGE_SUBCOMMANDS = new Set(["install", "i", "add", "remove", "rm", "uninstall", "un", "update", "upgrade", "up", "ci", "info", "view", "ls", "list", "outdated", "audit", "link", "unlink", "why", "init", "create"]);

const isCli = (word) => /^supabase(?:@.+)?$/.test(word.split("/").pop());
const isOn = (args, flag) => args.some((a) => a === flag || a === `${flag}=true`);

/** The arguments of each word that may be the Supabase CLI: `npx -p supabase supabase db push` has two. */
function cliCalls(words) {
  const start = commandStart(words);
  const head = words[start]?.split("/").pop() ?? "";
  if (isCli(head)) return [words.slice(start + 1)];
  if (!LAUNCHERS.has(head)) return [];
  if (PACKAGE_MANAGERS.has(head) && PACKAGE_SUBCOMMANDS.has(words[start + 1])) return [];
  return words.flatMap((word, i) => (i > start && isCli(word) ? [words.slice(i + 1)] : []));
}

function subcommand(args) {
  const words = [];
  for (let i = 0; i < args.length && words.length < 3; i += 1) {
    if (VALUE_FLAGS.has(args[i])) i += 1;
    else if (!args[i].startsWith("-")) words.push(args[i]);
  }
  if (words[0] === "pull") return "pull";
  if (words[0] === "migrations") words[0] = "migration"; // the CLI accepts both
  return words.slice(0, words[0] === "db" && words[1] === "remote" ? 3 : 2).join(" ");
}

/** Whether the call is aimed at a remote database. `--remote` (CLI 3) takes a project, a branch or a URL. */
function isRemote(args, sub) {
  if (REMOTE_ONLY.has(sub)) return true;
  const at = args.findIndex((a) => /^--db-url(?:=|$)/.test(a));
  if (at !== -1) return !LOCAL_URL.test(args[at].split(/=(.*)/s)[1] ?? args[at + 1] ?? "");
  const target = args.find((a) => /^--remote(?:=|$)/.test(a));
  if (target) return !LOCAL_URL.test(target.slice("--remote=".length));
  if (isOn(args, "--linked") || args.some((a) => /^--project-ref(?:=|$)/.test(a))) return true;
  return REMOTE_BY_DEFAULT.has(sub) && !isOn(args, "--local");
}

const WRITES = /\b(?:insert|update|delete|merge|truncate|drop|alter|create|grant|revoke|call|do|copy|set|refresh|reindex|vacuum|into)\b/i;

/**
 * Whether `db query` was given SQL in the command line that only reads, or runs
 * with the CLI's own `--read-only`. Text it cannot see (a file, a variable,
 * `$(…)`) or cannot be sure to read (a comment, a backslash, a quote left open)
 * counts as a possible write. A select that calls a function with side effects
 * is not recognised.
 */
function onlyReads(args) {
  if (isOn(args, "--read-only")) return true;
  if (args.some((a) => /^(?:-f|--file)(?:=|$)/.test(a))) return false;
  const words = args.filter((a, i) => !a.startsWith("-") && !VALUE_FLAGS.has(args[i - 1]));
  const text = words.slice(2).join(" ");
  if (/--|\/\*|[\\$`]/.test(text)) return false;
  // One pass, so a quote of one kind inside the other does not start a string.
  const sql = text.replace(/'(?:[^']|'')*'|"[^"]*"/g, "_");
  const statements = sql.split(";").map((part) => part.trim()).filter(Boolean);
  return statements.length > 0 && !/['"]/.test(sql) && !WRITES.test(sql) && statements.every((part) => /^(?:select|with|explain|show)\b/i.test(part));
}

/** The first remote write in a command line, such as "supabase db push", or null. */
export function remoteWrite(command) {
  for (const { words } of expandSegments(command)) {
    for (const args of cliCalls(words)) {
      const sub = subcommand(args);
      if (![REMOTE_ONLY, REMOTE_BY_DEFAULT, LOCAL_BY_DEFAULT].some((known) => known.has(sub))) continue;
      if (["--dry-run", "--help", "-h"].some((flag) => isOn(args, flag)) || !isRemote(args, sub)) continue;
      // `db pull --declarative` only writes local files; a plain pull also records the migration remotely.
      if (sub === "db pull" && isOn(args, "--declarative")) continue;
      if (sub !== "db query" || !onlyReads(args)) return `supabase ${sub}`;
    }
  }
  return null;
}
