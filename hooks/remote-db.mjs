// Finds Supabase CLI calls that can write to a remote database (SPEC.md R9.7),
// so the hook can ask the user first. Nested shells are read by expandSegments,
// so `bash -c "supabase db push"` counts too. A call hidden in an npm script or
// a script file, and a direct `psql`, are not seen.
import { expandSegments } from "./git-command.mjs";

const VALUE_FLAGS = new Set(["--workdir", "--profile", "--network-id", "--output", "-o", "--output-format", "--log-level", "--dns-resolver", "--agent", "--db-url", "--password", "-p", "--file", "-f", "--version", "--last", "--status"]);
// Words that can stand before the CLI: wrappers and package runners.
const RUNNERS = new Set(["env", "command", "exec", "time", "nohup", "sudo", "then", "do", "else", "if", "while", "until", "{", "!", "npx", "pnpx", "bunx", "npm", "pnpm", "yarn", "bun", "x", "dlx", "run", "--"]);
// Remote unless told otherwise; the rest are local unless --linked or --db-url says so.
const REMOTE_BY_DEFAULT = new Set(["db push", "migration repair"]);
const LOCAL_BY_DEFAULT = new Set(["db reset", "db query", "migration up", "migration down", "seed buckets"]);
const LOCAL_URL = /^[a-z]+:\/\/(?:[^@/]*@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i;

const isCli = (word) => /^supabase(?:@.+)?$/.test(word.split("/").pop());
const isOn = (args, flag) => args.some((a) => a === flag || a === `${flag}=true`);

/** The arguments after `supabase`, or null when the command is something else. */
function cliArgs(words) {
  const at = words.findIndex(isCli);
  if (at === -1) return null;
  const before = words.slice(0, at);
  return before.every((w) => RUNNERS.has(w) || w.startsWith("-") || /^[A-Za-z_]\w*=/.test(w)) ? words.slice(at + 1) : null;
}

function subcommand(args) {
  const words = [];
  for (let i = 0; i < args.length && words.length < 2; i += 1) {
    if (VALUE_FLAGS.has(args[i])) i += 1;
    else if (!args[i].startsWith("-")) words.push(args[i]);
  }
  return words.join(" ");
}

function dbUrl(args) {
  const at = args.findIndex((a) => a === "--db-url" || a.startsWith("--db-url="));
  if (at === -1) return null;
  return args[at].includes("=") ? args[at].slice("--db-url=".length) : (args[at + 1] ?? "");
}

/** The first remote write in a command line, such as "supabase db push", or null. */
export function remoteWrite(command) {
  for (const { words } of expandSegments(command)) {
    const args = cliArgs(words);
    if (!args) continue;
    const sub = subcommand(args);
    if (!REMOTE_BY_DEFAULT.has(sub) && !LOCAL_BY_DEFAULT.has(sub)) continue;
    if (["--dry-run", "--help", "-h"].some((flag) => isOn(args, flag))) continue;
    const url = dbUrl(args);
    const remote = url !== null ? !LOCAL_URL.test(url) : isOn(args, "--linked") || (REMOTE_BY_DEFAULT.has(sub) && !isOn(args, "--local"));
    if (remote) return `supabase ${sub}`;
  }
  return null;
}
