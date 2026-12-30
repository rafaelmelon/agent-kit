import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { secretReach } from "./env-command.mjs";
import { expandBraces } from "./env-paths.mjs";

const HOOK = fileURLToPath(new URL("./block-env-access.mjs", import.meta.url));
const created = [];
after(() => created.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A folder with the given files; secret ones are unreadable, so opening one would fail. */
function folder(...paths) {
  const dir = mkdtempSync(join(tmpdir(), "env-guard-"));
  created.push(dir);
  for (const path of paths) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), "TOKEN=not-a-real-secret\n");
    if (/\.env(?!\.example)/.test(path)) chmodSync(join(dir, path), 0o000);
  }
  return dir;
}

const denied = (commands, cwd = "/") => commands.forEach((c) => assert.ok(secretReach(c, cwd), `should deny: ${c}`));
const allowed = (commands, cwd = "/") => commands.forEach((c) => assert.equal(secretReach(c, cwd), null, `should allow: ${c}`));

test("AC-KIT-032: a wildcard that can match a secret env file is denied", () => {
  denied(["cat .e*", "cat .en?", "cat .??*", "cat .*", "head apps/web/.e*", "cat .[e]nv", "cat .{env,npmrc}", "cp .e* /tmp/x", 'bash -c "cat .e*"', 'echo "$(cat .e*)"', "ls .e* | xargs cat", "cat < .en?", "(ls .e*) | xargs cat", "bash -c 'ls .e*' | xargs cat", 'eval "cat .e*"', 'eval "ls .e*" | xargs cat', "echo \"it's\"; cat .e* 'x'", "# it's\ncat .e* 'x'"]);
});

test("AC-KIT-032: other wildcards, and patterns in quotes, are allowed", () => {
  allowed(["cat *.ts", "ls .e*", "ls -d .*", "rm -rf .next/*", "cat .eslintrc*", "cat .github/*", "cat .env.example*", "grep -E '.*foo' a.ts", 'grep -oE "https://.*" a.md', "sed 's/.*//' a.txt", "jq '.[] | .name' a.json", 'jq ".[\\"env\\"]" a.json', "node -e 'a.match(/.*/)'", 'python3 -c "re.findall(r\'\\`\\`\\`(.*?)\\`\\`\\`\', t)"', "git log --oneline -- src/*"]);
});

test("AC-KIT-032: a recursive grep over a folder that holds a secret env file is denied", () => {
  const dir = folder("apps/web/.env.local", "src/a.ts", "docs/a.md");
  denied(["grep -rn TOKEN .", "grep -r TOKEN", "grep -R TOKEN apps", "grep --recursive TOKEN .", "grep -rnA 3 TOKEN .", "grep -r -e TOKEN .", "cd apps && grep -r TOKEN .", "grep -rn TOKEN . 2>/dev/null | head", `grep -r TOKEN ${dir}`], dir);
  denied(["LC_ALL=C grep -rn TOKEN .", "if true; then grep -rn TOKEN .; fi", "grep -rn TOKEN apps/*", "grep -rn TOKEN *", "grep -rn TOKEN **/web", "grep -rn --exclude=.env TOKEN .", "grep -rn --include='.env*' TOKEN ."], dir);
  assert.equal(secretReach("grep -rn TOKEN .", dir), "grep");
});

test("AC-KIT-032: a recursive grep that cannot print one is allowed", () => {
  const dir = folder("apps/web/.env.local", "src/a.ts", "node_modules/x/.env");
  allowed(["grep -rn TOKEN src", "grep -n TOKEN src/a.ts", "grep -rl TOKEN .", "grep -rn --include='*.ts' TOKEN .", "grep -rn --exclude='.env*' TOKEN .", "grep -rn --exclude-dir=web TOKEN .", "git grep TOKEN", "grep -rn TOKEN $(ls src)", "grep -rn TOKEN src/*", "LC_ALL=C grep -rn --exclude='.env*' TOKEN .", "grep -rn --exclude=.env.local TOKEN ."], dir);
  allowed(["grep -rn TOKEN ."], folder("src/a.ts", ".env.example", "node_modules/x/.env"));
});

test("AC-KIT-036: names sent to a file, a variable path and a brace list are denied", () => {
  const dir = folder("apps/web/.env.local", "src/a.ts");
  denied(["ls .e* > list; xargs cat < list", "ls .e* >> list", "echo .e* > list", "ls .e* 2> list", "ls .e* &> list", "ls -d .e* > /tmp/names && cat /tmp/names"], dir);
  denied(["grep -rn TOKEN $PWD", "grep -rn TOKEN ${PWD}", "grep -rn TOKEN $PWD/apps", "cd apps && grep -rn TOKEN $PWD", "grep -rn TOKEN {apps/web,src}", "grep -rn TOKEN {src,apps/{web,api}}", "grep -rn TOKEN {apps,docs}/web"], dir);
});

test("AC-KIT-036: the same forms over a folder without a secret file, and writes that go nowhere, are allowed", () => {
  const dir = folder("apps/web/a.ts", "src/a.ts");
  allowed(["grep -rn TOKEN $PWD", "grep -rn TOKEN {apps/web,src}", "grep -rn TOKEN ${PWD}/src", "grep -rn TOKEN $OTHER"], dir);
  allowed(["ls .e* > /dev/null", "ls .e* 2>/dev/null", "ls .e* 2>&1", "ls .e* &> /dev/null", "ls .e* >/dev/null 2>&1"]);
});

test("AC-KIT-036: a brace list longer than the cap is denied, quickly, and never read in part", () => {
  const dir = folder("zz/h9/.env.local", "zz/p0/a.ts");
  const many = Array.from({ length: 70 }, (_, i) => `p${i}`);
  denied([`grep -rn T zz/{${many.join(",")},h9}`, `grep -rn T zz/{h9,${many.join(",")}}`], dir);
  const started = Date.now();
  denied([`grep -rn T ${"{x,y}".repeat(40)}`], dir);
  assert.ok(Date.now() - started < 500, `took ${Date.now() - started} ms`);
  // Without a secret in reach a list under the cap is allowed; a nested one that stays under it too.
  const clean = folder("zz/a.ts");
  allowed([`grep -rn T zz/{${many.slice(0, 60).join(",")}}`, "grep -rn T {a,b}{c,d}{e,f}"], clean);
});

test("AC-KIT-036: expandBraces counts while it expands and says when the list is incomplete", () => {
  assert.deepEqual(expandBraces("{a,b}{c,d}"), { paths: ["ac", "ad", "bc", "bd"], complete: true });
  assert.deepEqual(expandBraces("plain"), { paths: ["plain"], complete: true });
  assert.equal(expandBraces(`{${Array.from({ length: 64 }, (_, i) => i).join(",")}}`).complete, true);
  const over = expandBraces(`{${Array.from({ length: 65 }, (_, i) => i).join(",")}}`);
  assert.equal(over.complete, false);
  assert.ok(over.paths.length <= 64);
  const started = Date.now();
  assert.equal(expandBraces("{x,y}".repeat(30)).complete, false);
  assert.ok(Date.now() - started < 500, `took ${Date.now() - started} ms`);
});

test("AC-KIT-036: names written to a file through a filter that follows, or a descriptor, are denied", () => {
  denied(["ls .e* | cat > list; xargs cat < list", "ls .e* | head > list", "ls .e* | sort >> list", "exec 3>list; ls .e* >&3", "ls .e* >&3", "echo .e* 1>&3"]);
  allowed(["ls .e* | head -3", "ls .e* | cat 2>/dev/null", "ls .e* 2>&1 | head", "ls .e* >&2", "ls .e* 1>&2"]);
});

test("AC-KIT-037: a listing in a nested shell or a plain group is allowed; a read there, or a listing that is piped on, is not", () => {
  allowed(["bash -c 'ls -d .*'", "(cd src && ls -d .*)", "sh -c 'echo .e*'", "(ls -d .*)", "(cd src && ls -d .*); echo done", 'eval "ls .e*"']);
  denied(["bash -c 'cat .*'", "(cd src && cat .*)", "bash -c 'ls -d .*' | xargs cat", "(ls -d .*) | xargs cat", "(cd src && ls -d .*) | xargs cat", "bash -c 'ls -d .*' > list", "cat $(bash -c 'ls -d .*')", "(ls -d .*) > list", "bash -c 'ls .e*; cat .e*'", "(cd src && ls -d .*; cat .*)", 'eval "ls .e*" | xargs cat', "echo $(ls -d .*)"]);
});

test("AC-KIT-033: naming a secret env file without opening it is allowed", () => {
  allowed([
    'git commit -m "docs: explain .env handling"',
    'git add a.md && git commit -q -m "fix: x" -m "Reads .env.local no more"',
    "git commit -m \"$(cat <<'EOF'\nfix: x\n\nNever opens .env files.\nEOF\n)\"",
    'echo ".env" >> .gitignore',
    "echo .env.local",
    "ls -la .env",
    "ls .env* && npm test",
    "git check-ignore .env",
    "git commit -q -F - <<'EOF'\nfix: never opens .env files\nEOF",
    "cat a.json | head -3; ls -a .env* 2>/dev/null | head",
    "ls .env.local >/dev/null 2>&1 && echo yes | wc -l",
    "git -C apps/web check-ignore -v .env.local",
  ]);
});

test("AC-KIT-033: reading one, or writing into it, is still denied next to a harmless mention", () => {
  denied([
    "ls .env && cat .env",
    'git commit -m "docs: .env" && cat .env',
    'git commit -m "$(cat .env)"',
    "git commit -m \"$(cat <<'EOF'\nx\nEOF\ncat .env\n)\"",
    'git commit -m "$(cat <<EOF\n$(cat .env)\nEOF\n)"',
    "git commit -F .env",
    "git commit -m x .env",
    "git add .env",
    "echo X=1 > .env",
    "echo X=1 >> .env.local",
    "echo X=1 >.env",
    "echo X=1 >| .env",
    "ls .env* | xargs cat",
    "ls .env* | head -1 | xargs cat",
    "ls .env* | while read f; do cat $f; done",
    "git commit -F - <<'EOF'\nx\nEOF\ncat .env",
    "git commit -F - < .env",
    "cat $(ls .env*)",
    "(ls .env*) | xargs cat",
    "{ echo a; ls .env*; } 2>/dev/null | xargs cat",
    "if true; then echo a; ls .env*; fi | xargs cat",
    'while read -r f; do cat "$f"; done < <(ls .env*)',
    'ls .env && cat "$_"',
    "echo X=1 >& .env",
    "echo X=1 >! .env",
    "echo X=1 &>> .env",
    'echo X=1 >"my dir/.env"',
    "F=.env; cat $F",
    "for f in .env; do cat $f; done",
    'cat .e""nv',
    "cat <<EOF > .env\nX=1\nEOF",
    "python3 - <<'EOF'\nprint(open('.env').read())\nEOF",
    'bash -c "cat .env"',
  ]);
});

test("the hook uses the session's folder and says how to search instead", () => {
  const dir = folder(".env", "src/a.ts");
  const run = (command) => execFileSync("node", [HOOK], { input: JSON.stringify({ tool_name: "Bash", cwd: dir, tool_input: { command } }), encoding: "utf8" });
  const out = JSON.parse(run("grep -rn TOKEN .")).hookSpecificOutput;
  assert.equal(out.permissionDecision, "deny");
  assert.match(out.permissionDecisionReason, /git grep/);
  assert.equal(run("grep -rn TOKEN src"), "");
});
