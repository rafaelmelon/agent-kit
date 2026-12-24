// Which tool calls reach a secret env file (SPEC.md R1.2). Paths and globs are
// judged here; shell commands in hooks/env-command.mjs, which uses these path
// rules (the two modules import each other, for functions only).
import { secretReach } from "./env-command.mjs";

const TEMPLATE_SUFFIXES = new Set(["example", "sample", "template", "dist"]);
const ENV_BASENAME = /^\.env(?:\.(.+))?$/;
const ENV_GLOB = /(?:^|[\\/{,])\.env(?:\.[^\\/]*)?[*?[]/;

export function isTemplateSuffix(suffix) {
  if (!suffix) return false;
  const last = suffix.split(".").filter(Boolean).pop();
  return TEMPLATE_SUFFIXES.has(last);
}

export function isSecretEnvPath(value) {
  if (typeof value !== "string" || value === "") return false;
  const basename = value.split(/[\\/]/).pop();
  const match = ENV_BASENAME.exec(basename);
  if (!match) return false;
  return !isTemplateSuffix(match[1]);
}

export function isSecretEnvGlob(value) {
  return typeof value === "string" && (ENV_GLOB.test(value) || isSecretEnvPath(value));
}

export function commandTouchesSecretEnv(command, cwd) {
  return secretReach(command, cwd) !== null;
}

/** Why a tool call is denied ("file", "wildcard" or "grep"), or null when it is allowed. */
export function denial(event) {
  const input = event?.tool_input ?? {};
  if (event?.tool_name === "Bash") return secretReach(input.command, event.cwd);
  const paths = [input.file_path, input.notebook_path, input.path];
  for (const edit of input.edits ?? []) paths.push(edit?.file_path);
  return paths.some(isSecretEnvPath) || isSecretEnvGlob(input.glob) ? "file" : null;
}

export function decide(event) {
  return denial(event) ? "deny" : "allow";
}
