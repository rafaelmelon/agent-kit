import { test } from "node:test";
import assert from "node:assert/strict";
import { findings } from "./guard.mjs";

const change = (path, before, after) => ({ path, oldPath: path, status: "M", added: [], before, after });
const jest = (inner) => `{\n  "jest": {\n    "coverageThreshold": {\n${inner}\n    }\n  }\n}\n`;
const GLOBAL = (n) => `      "global": { "lines": ${n}, "branches": 80 }`;
const API = `      "./src/api/": { "lines": 60, "branches": 50 },`;

test("AC-KIT-026: a per-path threshold inserted before global is not a lowered one", () => {
  assert.deepEqual(findings([change("package.json", jest(GLOBAL(90)), jest(`${API}\n${GLOBAL(90)}`))]), []);
  const vitest = (inner) => `export default {\n  test: { coverage: { thresholds: {\n${inner}\n  } } },\n};\n`;
  const before = vitest("    lines: 90,");
  const after = vitest("    'src/api/**': { lines: 60 },\n    lines: 90,");
  assert.deepEqual(findings([change("vitest.config.ts", before, after)]), []);
});

test("AC-KIT-026: lowering or removing an existing threshold is still found, by key path", () => {
  const lowered = findings([change("package.json", jest(`${API}\n${GLOBAL(90)}`), jest(`${API}\n${GLOBAL(80)}`))]);
  assert.deepEqual(lowered.map((f) => [f.line, f.detail]), [[5, "lines 90 -> 80"]]);
  const removed = findings([change("package.json", jest(`${API}\n${GLOBAL(90)}`), jest(GLOBAL(90)))]);
  assert.deepEqual(removed.map((f) => f.detail).sort(), ["branches 50 removed", "lines 60 removed"]);
});

test("AC-KIT-026: YAML thresholds are paired by their nesting", () => {
  const codecov = (extra) => `coverage:\n  status:\n    project:\n${extra}      default:\n        target: 80%\n`;
  const added = codecov("      api:\n        target: 60%\n");
  assert.deepEqual(findings([change("codecov.yml", codecov(""), added)]), []);
  assert.deepEqual(findings([change("codecov.yml", added, added.replace("80%", "70%"))]).map((f) => f.detail), ["target 80 -> 70"]);
});

test("AC-KIT-026: quotes and braces in comments do not shift the key paths", () => {
  const vitest = (inner) => `export default {\n  test: { coverage: { thresholds: {\n    // don't lower these\n    /* per-path: { lines } */\n${inner}\n  } } },\n};\n`;
  assert.deepEqual(findings([change("vitest.config.ts", vitest("    lines: 90,"), vitest("    'src/api/**': { lines: 60 },\n    lines: 90,"))]), []);
  const lowered = findings([change("vitest.config.ts", vitest("    lines: 90,"), vitest("    lines: 80,"))]);
  assert.deepEqual(lowered.map((f) => f.detail), ["lines 90 -> 80"]);
});
