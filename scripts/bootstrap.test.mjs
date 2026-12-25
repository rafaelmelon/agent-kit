import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const KIT = fileURLToPath(new URL("./kit.mjs", import.meta.url));
const bootstrap = (...args) => spawnSync("node", [KIT, "bootstrap", ...args], { encoding: "utf8" });

function project(t, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "bootstrap-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

/** Every file under dir with its bytes and modification time. */
function snapshot(dir) {
  const out = {};
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else out[relative(dir, path)] = [readFileSync(path, "utf8"), statSync(path).mtimeMs];
    }
  };
  walk(dir);
  return out;
}

const NEXT_PKG = {
  name: "web",
  scripts: { dev: "next dev", build: "next build", lint: "next lint", test: "vitest run" },
  dependencies: { next: "15.0.0", react: "19.0.0" },
  devDependencies: { typescript: "5.6.0", vitest: "2.1.0", eslint: "9.0.0" },
};
const NEXT_FILES = {
  "package.json": `${JSON.stringify(NEXT_PKG, null, 2)}\n`,
  "tsconfig.json": '{ "compilerOptions": { "strict": true } }\n',
  "next.config.mjs": "export default {};\n",
  "eslint.config.mjs": "export default [];\n",
};

test("AC-KIT-009: bootstrap on a bare project creates the baseline, and a second run changes nothing", (t) => {
  const dir = project(t);
  const dry = bootstrap(dir);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /create AGENTS\.md\ncreate CLAUDE\.md\ncreate docs\/SPEC\.md/);
  assert.deepEqual(readdirSync(dir), [], "a dry run writes nothing");
  const first = bootstrap(dir, "--apply");
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(readdirSync(dir).sort(), ["AGENTS.md", "CLAUDE.md", "docs"]);
  assert.equal(readFileSync(join(dir, "CLAUDE.md"), "utf8"), "@AGENTS.md\n");
  assert.match(readFileSync(join(dir, "docs", "SPEC.md"), "utf8"), /^# Bootstrap /, "spec starts with # Title (R2.2)");
  assert.equal(existsSync(join(dir, ".git")), false, "git init only with --git-init");
  const before = snapshot(dir);
  const second = bootstrap(dir, "--apply");
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /nothing to do/);
  assert.match(second.stdout, /wrote nothing/);
  assert.deepEqual(snapshot(dir), before);
});

test("AC-KIT-009: git init runs only when asked", (t) => {
  const dir = project(t);
  bootstrap(dir, "--apply", "--git-init");
  assert.equal(existsSync(join(dir, ".git")), true);
});

test("AC-KIT-009: an existing spec outside docs/SPEC.md is reported, not moved", (t) => {
  const dir = project(t, { "SPEC.md": "# Mine\n" });
  const run = bootstrap(dir, "--apply");
  assert.match(run.stdout, /note: spec found at SPEC\.md: not moved/);
  assert.equal(existsSync(join(dir, "docs", "SPEC.md")), false);
  assert.equal(readFileSync(join(dir, "SPEC.md"), "utf8"), "# Mine\n");
});

test("AC-KIT-045: a project with a package.json gets the baseline, and its own files stay byte for byte", (t) => {
  const pkg = { ...NEXT_PKG, scripts: { ...NEXT_PKG.scripts, "check:fast": "eslint src" } };
  const files = { ...NEXT_FILES, "package.json": `${JSON.stringify(pkg, null, 2)}\n` };
  const dir = project(t, files);
  const run = bootstrap(dir, "--apply");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /wrote: AGENTS\.md, CLAUDE\.md, docs\/SPEC\.md\n/);
  for (const [path, text] of Object.entries(files)) assert.equal(readFileSync(join(dir, path), "utf8"), text, path);
  assert.deepEqual(readdirSync(dir).sort(), ["AGENTS.md", "CLAUDE.md", "docs", ...Object.keys(files)].sort());
  const before = snapshot(dir);
  assert.match(bootstrap(dir, "--apply").stdout, /nothing to do/);
  assert.deepEqual(snapshot(dir), before);
});

test("bootstrap exits 2 when the project folder does not exist", () => {
  assert.equal(bootstrap("/no/such/project").status, 2);
});
