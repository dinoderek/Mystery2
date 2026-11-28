/**
 * Whether a checkout's installed dependencies are its own and work, and the
 * install that makes them so. Doctor, `./dev deps`, `./dev run` and the gate
 * all ask here first.
 *
 * Two ways to get them wrong, neither of which Node reports: a worktree with no
 * `node_modules` resolves packages from a checkout above it (a harness worktree
 * under `.claude/worktrees/` picks up the main checkout's, whose `@my2/*` links
 * point at the main checkout's code), and an install whose native builds npm
 * skipped (a dependency's install script runs only once `allowScripts` in
 * `package.json` approves it).
 *
 * Only Node builtins load here: this runs before the dependencies are known to
 * be usable.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { npmBin } from "./process.mjs";

/**
 * Whether the installed dependencies need `npm ci`: none installed, or the
 * lock file is newer than the install npm last recorded (a checkout with no
 * lock file has nothing to be stale against). npm rewrites
 * `node_modules/.package-lock.json` on every install, so its age is the age of
 * the install.
 *
 * @param {string} root
 */
export function dependenciesStale(root) {
  let installed;
  try {
    installed = fs.statSync(
      path.join(root, "node_modules", ".package-lock.json"),
    );
  } catch {
    return true;
  }
  try {
    return (
      fs.statSync(path.join(root, "package-lock.json")).mtimeMs >
      installed.mtimeMs
    );
  } catch {
    // Nothing to compare with: an install exists, so it stands.
    return false;
  }
}

/**
 * The workspace packages `package.json` declares, as `{ name, dir }`. A
 * workspace entry is a directory or `<dir>/*`, as this repo writes them.
 *
 * @param {string} root
 * @returns {Array<{ name: string, dir: string }>}
 */
export function workspacePackages(root) {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, "package.json"), "utf8"),
  );
  const dirs = (manifest.workspaces ?? []).flatMap((entry) => {
    if (!entry.endsWith("/*")) return [path.join(root, entry)];
    const parent = path.join(root, entry.slice(0, -2));
    return fs
      .readdirSync(parent, { withFileTypes: true })
      .filter((child) => child.isDirectory())
      .map((child) => path.join(parent, child.name));
  });
  return dirs
    .filter((dir) => fs.existsSync(path.join(dir, "package.json")))
    .map((dir) => ({
      name: JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"))
        .name,
      dir,
    }));
}

/** @param {string} file */
function realpathOrNull(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return null;
  }
}

/**
 * Loads each native dependency from `root` and uses it once. Returns a problem
 * line for each that fails.
 *
 * @param {string} root
 * @returns {string[]}
 */
export function nativeProblems(root) {
  const load = createRequire(path.join(root, "package.json"));
  const checks = [
    ["better-sqlite3", () => new (load("better-sqlite3"))(":memory:").close()],
    ["esbuild", () => load("esbuild").transformSync("let a = 1")],
  ];
  const problems = [];
  for (const [name, use] of checks) {
    try {
      use();
    } catch (error) {
      problems.push(
        `${name} does not work: ${String(error.message).split("\n")[0]}. ` +
          "If npm skipped its install script, approve the installed version with `npm install-scripts approve " +
          `${name}\``,
      );
    }
  }
  return problems;
}

/**
 * What is wrong with the checkout's dependencies, one line each; empty when
 * they are its own, match the lock file, and the native ones work.
 *
 * @param {string} root
 * @param {{ natives?: (root: string) => string[] }} [options]
 * @returns {string[]}
 */
export function findDependencyProblems(
  root,
  { natives = nativeProblems } = {},
) {
  if (!fs.existsSync(path.join(root, "node_modules", ".package-lock.json"))) {
    return [
      `${root} has no dependencies installed of its own, so Node would load another checkout's ` +
        "(the main checkout's, for a worktree inside it)",
    ];
  }
  const problems = [];
  if (dependenciesStale(root))
    problems.push("package-lock.json is newer than the installed dependencies");
  for (const { name, dir } of workspacePackages(root)) {
    const linked = realpathOrNull(path.join(root, "node_modules", name));
    if (linked !== fs.realpathSync(dir)) {
      problems.push(
        `node_modules/${name} is ${linked ? `linked to ${linked}` : "missing"}, not ${dir}`,
      );
    }
  }
  return [...problems, ...natives(root)];
}

/** The line that ends every report of a problem: what to run. */
export const DEPENDENCY_REMEDY =
  "Run `./dev deps` (or `./dev doctor`) in this checkout to install them.";

/**
 * Runs `npm ci` in a checkout. Returns its exit status.
 *
 * @param {string} root
 * @param {{ stdio?: import("node:child_process").StdioOptions }} [options]
 */
export function installDependencies(root, { stdio = "inherit" } = {}) {
  const result = spawnSync(npmBin, ["ci"], { cwd: root, stdio });
  return result.status ?? 1;
}

/**
 * Installs the dependencies if they have a problem, then checks again. Returns
 * the problems left: empty when the checkout is usable.
 *
 * @param {string} root
 * @param {{ log?: (line: string) => void, install?: (root: string) => number, find?: (root: string) => string[] }} [options]
 * @returns {string[]}
 */
export function ensureDependencies(
  root,
  {
    log = console.log,
    install = installDependencies,
    find = findDependencyProblems,
  } = {},
) {
  const before = find(root);
  if (before.length === 0) return [];
  for (const problem of before) log(`...  ${problem}`);
  log("...  running npm ci");
  if (install(root) !== 0) return ["npm ci failed"];
  return find(root);
}
