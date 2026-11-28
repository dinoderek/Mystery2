/**
 * Exits non-zero, saying what is wrong and what to run, when this checkout's
 * dependencies are not its own or do not work (`lib/dependencies.mjs`). Runs
 * in front of `npm run dev` and `npm run prod`; the gate runner and `./dev run`
 * make the same check themselves.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEPENDENCY_REMEDY,
  findDependencyProblems,
} from "./lib/dependencies.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const problems = findDependencyProblems(root);
if (problems.length > 0) {
  console.error(
    `The dependencies are not usable:\n${problems.map((line) => `  ${line}`).join("\n")}\n${DEPENDENCY_REMEDY}`,
  );
  process.exit(1);
}
