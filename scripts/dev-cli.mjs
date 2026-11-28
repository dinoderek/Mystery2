/**
 * The logic behind `./dev`, the one entry point for provisioning a worktree,
 * checking a host, running the game and running the gate. `dev` itself only
 * calls `main`.
 *
 * `run` and `test` build a command for the game starter (`scripts/dev.mjs`) and
 * the gate runner (`scripts/run-test-gate.mjs`) and hand over to it; `eval`
 * calls the evaluation dispatcher in-process. This file implements none of them.
 *
 * Only Node builtins and `scripts/lib` load at the top: `./dev doctor` must run
 * on a fresh clone with no dependencies installed, so the evaluation code (which
 * needs them) loads only for the commands that use it.
 */

import { spawnSync } from "node:child_process";
import path from "node:path";

import { DEPENDENCY_REMEDY, findDependencyProblems } from "./lib/dependencies.mjs";
import { runDeps } from "./lib/dev-deps.mjs";
import { runDoctor } from "./lib/dev-doctor.mjs";
import { DevError, createWorktree, releaseWorktree } from "./lib/dev-worktree.mjs";

/** The help text `./dev` prints with no verb, or after a usage error. */
export const USAGE = `Usage: ./dev <verb> [args]

  doctor                           check this host; install what is missing
  deps [--hook]                    install this checkout's dependencies if they are missing, stale or broken
  run [--ai <name>] [--db <name>]  start the game (what \`npm run dev\` does), narrating with an AI from ai.json
  run --lan [--ai <n>] [--db <n>]  serve the game to other devices on WiFi and Tailscale (prod database by default)
  sessions [--since <d>] [--profile <n>] [--database <name|file>] [--json]
                                   list the games in a database
  sessions bundle [<date>]         snapshot prod into that day's playtest folder (for a killed server)
  test [step ...]                  run the gate (what \`npm test\` does), or only the named steps
  generate [args]                 generate a mystery blueprint (no images)
  gen-images [args]               generate artwork for a blueprint
  eval [command] [args]            run an evaluation command; with none, list them
  worktree create <branch>         add a worktree beside the clone, with dependencies installed
  worktree release <branch>        remove that worktree and its development database
`;

/** @typedef {{ command: string, args: string[], cwd: string }} Command */

/** The game starter, with the arguments `./dev run` was given. @returns {Command} */
export function buildRunCommand(root, args) {
  return { command: process.execPath, args: [path.join(root, "scripts", "dev.mjs"), ...args], cwd: root };
}

/** The gate runner, with the steps `./dev test` was given. @returns {Command} */
export function buildTestCommand(root, steps) {
  return { command: process.execPath, args: [path.join(root, "scripts", "run-test-gate.mjs"), ...steps], cwd: root };
}

/**
 * Stops a command that needs the dependencies when they are not this
 * checkout's own or do not work, naming what is wrong and what to run.
 *
 * @param {string} root @param {(text: string) => void} err
 * @returns {boolean} true when they are usable
 */
export function dependenciesUsable(root, err, find = findDependencyProblems) {
  const problems = find(root);
  if (problems.length === 0) return true;
  err(`dev: the dependencies are not usable:\n${problems.map((line) => `  ${line}`).join("\n")}\n${DEPENDENCY_REMEDY}`);
  return false;
}

/** @param {Command} command @returns {number} */
function execute({ command, args, cwd }) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

/**
 * Runs one `./dev` invocation and returns its exit status.
 *
 * @param {string[]} argv arguments after `./dev`
 * @param {{ root: string, out?: (text: string) => void, err?: (text: string) => void, execute?: (command: Command) => number, evalCommands?: readonly object[], env?: NodeJS.ProcessEnv, imageDependencies?: object }} context
 *   `root` is the checkout `dev` lives in
 * @returns {Promise<number>}
 */
export async function main(
  argv,
  {
    root,
    out = console.log,
    err = console.error,
    execute: exec = execute,
    evalCommands,
    env = process.env,
    imageDependencies,
    findDependencies = findDependencyProblems,
    deps = runDeps,
  },
) {
  const [verb, ...rest] = argv;

  try {
    switch (verb) {
      case undefined:
        out(USAGE.trimEnd());
        return 0;
      case "doctor":
        return await runDoctor(root, { log: out });
      case "deps":
        return deps(rest, { root, out, err });
      case "run":
        if (!dependenciesUsable(root, err, findDependencies)) return 1;
        return exec(buildRunCommand(root, rest));
      case "test":
        return exec(buildTestCommand(root, rest));
      case "sessions": {
        if (rest[0] === "bundle") {
          const { runBundle } = await import("./lib/playtest-recording.mjs");
          return await runBundle(rest.slice(1), { root, out, err, env });
        }
        const { runSessions } = await import("./lib/dev-sessions.mjs");
        return await runSessions(rest, { root, out, err, env });
      }
      case "generate": {
        const { runEval } = await import("../evaluation/core/dispatch.ts");
        const { generateCommand } = await import("../evaluation/generate/commands.ts");
        return await runEval(["generate", ...rest], { root, out, err, env }, [generateCommand]);
      }
      case "gen-images": {
        const { runImageCommand } = await import("./generate-blueprint-images.mjs");
        return await runImageCommand(rest, { out, err, env, ...imageDependencies });
      }
      case "eval": {
        if (rest[0] === "generate") {
          err("Use ./dev generate instead of ./dev eval generate.");
          return 1;
        }
        const { runEval } = await import("../evaluation/core/dispatch.ts");
        const commands = evalCommands ?? (await import("../evaluation/commands.ts")).COMMANDS;
        return await runEval(rest, { root, out, err, env: process.env }, commands);
      }
      case "worktree": {
        const [action, branch, ...extra] = rest;
        if ((action === "create" || action === "release") && branch && extra.length === 0) {
          const run = action === "create" ? createWorktree : releaseWorktree;
          run(branch, { cwd: root, log: out });
          return 0;
        }
        err(`./dev worktree needs "create <branch>" or "release <branch>"\n\n${USAGE}`);
        return 2;
      }
      default:
        err(`Unknown verb "${verb}"\n\n${USAGE}`);
        return 2;
    }
  } catch (error) {
    if (error instanceof DevError) {
      err(`dev: ${error.message}`);
      return 1;
    }
    throw error;
  }
}
