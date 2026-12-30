import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { remoteWrite } from "./remote-db.mjs";

const HOOK = fileURLToPath(new URL("./ask-remote-db.mjs", import.meta.url));
const REMOTE_URL = "postgresql://postgres:x@db.abc.supabase.co:5432/postgres";
const LOCAL_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

test("AC-KIT-031: a Supabase call that can write to a remote database is found", () => {
  for (const command of [
    "supabase db push",
    "supabase db push --linked",
    "supabase --workdir apps/web db push --include-all",
    "npx supabase db push",
    "npx -y supabase@latest db push",
    "pnpm dlx supabase db push",
    "cd apps/web && FOO=1 supabase db push",
    "echo y | supabase db push",
    'bash -c "supabase db push"',
    "/opt/homebrew/bin/supabase db push",
    "supabase db reset --linked",
    "supabase migration up --linked",
    "supabase migration down --linked",
    "supabase migration repair 20260101 --status applied",
    `supabase migration up --db-url ${REMOTE_URL}`,
    `supabase db push --db-url=${REMOTE_URL}`,
    'supabase db query --linked "delete from movies"',
    'supabase db query --linked "with gone as (delete from movies returning id) select * from gone"',
    'supabase db query --linked "explain analyze update movies set title = 1"',
    'supabase db query --linked "$SQL"',
    'supabase db query --linked "select 1; $MORE"',
    'supabase db query --linked "$(cat q.sql)"',
    "supabase db query --linked -f q.sql",
    "supabase db query --linked",
    "supabase seed buckets --linked",
    "supabase db push --dry-run && supabase db push",
    "supabase db push --remote",
    "supabase db reset --remote --yes",
    "supabase migration up --remote=abcdefghijklmnopqrst --yes",
    `supabase db reset --remote=${REMOTE_URL}`,
    "supabase db reset --project-ref abcdefghijklmnopqrst",
    'supabase db query --remote --yes "delete from movies"',
    "supabase db pull --yes",
    "supabase migration squash --linked --yes",
    "supabase migrations up --linked",
    "supabase migrations down --remote --yes",
    "supabase migrations repair 20260101 --status applied",
    "npx supabase migrations squash --linked --yes",
    "supabase backups restore --timestamp 1767225600",
    "supabase backups restore -t 1767225600 --project-ref abcdefghijklmnopqrst",
    "supabase pull",
    "supabase pull --yes > pull.log",
    "supabase --workdir apps/web pull --remote=staging --yes",
    "supabase pull --remote-label staging --yes",
    "pnpm --filter web exec supabase db push",
    "dotenv -e x -- supabase db push",
    "npx -p supabase supabase db push",
    "sudo -u me supabase db push",
    "timeout 60 supabase db push",
    "if true; then supabase db push; fi",
    "supabase db query --linked \"select count(*) from movies; -- what's left\ndelete from movies where title = 'x'\"",
    "supabase db query --linked \"select 1 /* it's */; delete from movies where title = 'x'\"",
    "supabase db query --linked 'select \"it\'\\\'\'s\"; delete from movies where title = \"x\'\\\'\'\"'",
    "supabase db query --linked \"select E'\\\\''; delete from movies where title = ''\"",
    "supabase db query --linked \"select 1; comment on table movies is 'x'\"",
  ]) {
    assert.ok(remoteWrite(command), command);
  }
});

test("AC-KIT-031: local targets, dry runs, help and mentions do not ask", () => {
  for (const command of [
    "supabase db push --local",
    "supabase db push --dry-run",
    "supabase db push --help",
    `supabase db push --db-url ${LOCAL_URL}`,
    "supabase db reset",
    "supabase migration up",
    "supabase migration repair 20260101 --status applied --local",
    'supabase db query "select 1"',
    'supabase db query --linked "select count(*) from movies where created_at > now()"',
    "supabase db query --linked -o csv \"select id from notes where text = 'please delete me'\" | tail -2",
    'supabase db query --linked -o json "with r as (select 1) select * from r"',
    "supabase migration new push",
    "supabase db diff --linked",
    "supabase db pull --local",
    "supabase db pull --declarative",
    "supabase migration squash",
    "supabase migrations up",
    "supabase migrations list --linked",
    "supabase migrations repair 20260101 --status applied --local",
    "supabase backups list",
    "supabase backups restore --help",
    "supabase pull --dry-run",
    "supabase functions pull",
    `supabase db push --remote=${LOCAL_URL}`,
    'supabase db query --linked "select 1; select 2;"',
    "supabase db query --remote --read-only -f q.sql",
    "if true; then echo supabase db push; fi",
    "pnpm add -D supabase",
    'git commit -m "docs: explain supabase db push"',
    "grep -rn 'supabase db push' docs",
    "echo supabase db push",
    "npm test",
  ]) {
    assert.equal(remoteWrite(command), null, command);
  }
});

test("AC-KIT-038: the old name of db pull asks, and installing packages does not", () => {
  for (const command of [
    "supabase db remote commit",
    "supabase --workdir apps/web db remote commit",
    "npx supabase db remote commit",
    'bash -c "supabase db remote commit"',
    "supabase db remote commit --linked",
    "npx supabase db push",
    "npm exec supabase db push",
    "npm run supabase db push",
    "pnpm dlx supabase db push",
    "yarn supabase db push",
    "pnpm supabase db push",
  ]) {
    assert.ok(remoteWrite(command), command);
  }
  assert.equal(remoteWrite("supabase db remote commit"), "supabase db remote commit");
  for (const command of [
    "supabase db remote commit --local",
    "supabase db remote commit --help",
    "supabase db remote changes",
    "npm install supabase pull",
    "npm i -D supabase pull",
    "npm install -g supabase",
    "npm uninstall supabase db push",
    "pnpm add supabase pull",
    "yarn add supabase db push",
    "bun add -d supabase pull",
    "npm update supabase pull",
  ]) {
    assert.equal(remoteWrite(command), null, command);
  }
});

test("AC-KIT-038: an option value that looks like an install word does not hide a CLI call", () => {
  for (const command of [
    "npm --prefix install exec supabase db push",
    "pnpm --filter list exec supabase db push",
    "npm -w add exec supabase db push",
    "pnpm --filter web exec supabase db push",
  ]) {
    assert.equal(remoteWrite(command), "supabase db push", command);
  }
  assert.equal(remoteWrite("npm install supabase pull"), null);
  assert.equal(remoteWrite("npm i -D supabase pull"), null);
});

test("AC-KIT-031: the hook answers `ask` with the reason, and nothing otherwise", () => {
  const run = (input) => execFileSync("node", [HOOK], { input, encoding: "utf8" });
  const event = (command) => JSON.stringify({ tool_name: "Bash", tool_input: { command } });
  const out = JSON.parse(run(event("supabase db push"))).hookSpecificOutput;
  assert.equal(out.permissionDecision, "ask");
  assert.match(out.permissionDecisionReason, /supabase db push.*R9\.7/);
  assert.equal(run(event("supabase db reset")), "");
  assert.equal(run("not json"), "");
});

test("AC-KIT-030: the Supabase MCP server is read-only in Claude Code and Cursor", () => {
  for (const path of ["../.mcp.json", "../.cursor/mcp.json"]) {
    const config = JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
    assert.ok(config.mcpServers.supabase.args.includes("--read-only"), path);
  }
});
