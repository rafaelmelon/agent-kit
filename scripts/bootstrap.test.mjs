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

test("AC-KIT-018: a Next.js project gets the three check tiers wired to its own tools, configs untouched", (t) => {
  const dir = project(t, NEXT_FILES);
  const run = bootstrap(dir, "--apply");
  assert.equal(run.status, 0, run.stderr);
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  assert.deepEqual(
    [pkg.scripts["check:fast"], pkg.scripts["check:task"], pkg.scripts["check:full"]],
    ["tsc --noEmit && npm run lint", "node scripts/check-task.mjs vitest", "npm run check:fast && npm test && npm run build"],
  );
  assert.deepEqual(Object.keys(pkg.scripts).slice(0, 4), ["dev", "build", "lint", "test"], "existing scripts keep their order");
  assert.deepEqual({ ...pkg, scripts: undefined }, { ...NEXT_PKG, scripts: undefined }, "only scripts change");
  for (const config of ["tsconfig.json", "next.config.mjs", "eslint.config.mjs"]) {
    assert.equal(readFileSync(join(dir, config), "utf8"), NEXT_FILES[config], config);
  }
  assert.match(readFileSync(join(dir, "scripts", "check-task.mjs"), "utf8"), /vitest", "related", "--run"/);
  const before = snapshot(dir);
  bootstrap(dir, "--apply");
  assert.deepEqual(snapshot(dir), before);
});

test("AC-KIT-018: existing check scripts are kept, and jest projects use --findRelatedTests", (t) => {
  const pkg = { scripts: { test: "jest", "check:fast": "eslint src" }, devDependencies: { jest: "29.0.0", eslint: "9.0.0" } };
  const dir = project(t, { "package.json": JSON.stringify(pkg) });
  const run = bootstrap(dir, "--apply");
  assert.match(run.stdout, /check:fast already defined: kept/);
  const scripts = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).scripts;
  assert.equal(scripts["check:fast"], "eslint src");
  assert.equal(scripts["check:task"], "node scripts/check-task.mjs jest");
  assert.equal(scripts["check:full"], "npm run check:fast && npm test");
});

test("check-task with no changed files runs no tests and exits 0", (t) => {
  const dir = project(t, NEXT_FILES);
  bootstrap(dir, "--apply");
  for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"]]) {
    spawnSync("git", args, { cwd: dir });
  }
  const run = spawnSync("node", ["scripts/check-task.mjs", "vitest"], { cwd: dir, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /no changed files, nothing to test/);
});

test("bootstrap exits 2 when the project folder does not exist", () => {
  assert.equal(bootstrap("/no/such/project").status, 2);
});
