/**
 * `./dev deps [--hook]`: makes this checkout's dependencies its own and usable
 * (`dependencies.mjs`), installing them only when they are not.
 *
 * `--hook` is for an agent's session-start hook (`.claude/settings.json`,
 * `.codex/hooks.json`). It prints nothing when the dependencies are fine. An
 * install's output goes to a log file rather than into the agent's context,
 * and a failure is printed for the agent to read rather than failing the
 * session: the gate refuses to run on unusable dependencies either way.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DEPENDENCY_REMEDY,
  ensureDependencies,
  installDependencies,
} from "./dependencies.mjs";

export const DEPS_USAGE = "Usage: ./dev deps [--hook]";

/** Where `--hook` writes the install's output: one file per checkout. @param {string} root */
export function hookLogPath(root) {
  return path.join(os.tmpdir(), `dev-deps-${path.basename(root)}.log`);
}

/** `npm ci` with its output in `file`. @param {string} root @param {string} file */
function installToLog(root, file) {
  const fd = fs.openSync(file, "w");
  try {
    return installDependencies(root, { stdio: ["ignore", fd, fd] });
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * @param {string[]} args
 * @param {{ root: string, out: (text: string) => void, err: (text: string) => void, install?: (root: string) => number, find?: (root: string) => string[] }} context
 * @returns {number}
 */
export function runDeps(args, { root, out, err, install, find }) {
  const hook = args.length === 1 && args[0] === "--hook";
  if (args.length > 0 && !hook) {
    err(DEPS_USAGE);
    return 2;
  }

  if (!hook) {
    const left = ensureDependencies(root, { log: out, install, find });
    if (left.length === 0) {
      out(
        "ok   dependencies are this checkout's own, match package-lock.json, and the native ones load",
      );
      return 0;
    }
    for (const problem of left) err(`FAIL ${problem}`);
    return 1;
  }

  const logFile = hookLogPath(root);
  const lines = [];
  const left = ensureDependencies(root, {
    log: (line) => lines.push(line),
    install: install ?? ((dir) => installToLog(dir, logFile)),
    find,
  });
  if (lines.length === 0) return 0;
  if (left.length === 0) {
    out(
      `dev deps: this checkout's dependencies were missing or broken, and are now installed (npm output: ${logFile}).`,
    );
    return 0;
  }
  out(
    [
      "dev deps: this checkout's dependencies are not usable, and installing them did not fix it:",
      ...left.map((problem) => `  ${problem}`),
      `npm output: ${logFile}`,
      `The gate and the game refuse to run until this is fixed. ${DEPENDENCY_REMEDY}`,
    ].join("\n"),
  );
  return 0;
}
