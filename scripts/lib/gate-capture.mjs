/**
 * A captured gate run (`docs/testing.md`, "Capture"): what the gate runner
 * writes for Engine's `engine gate record --capture <id>`, and only when the
 * caller asked by setting `ENGINE_GATE_CAPTURE` to a fresh ID.
 *
 * Without that variable the runner writes nothing here, reads nothing here,
 * and its steps configure no extra report. With it, one capture at a time per
 * checkout:
 *
 * 1. takes the checkout's capture lock, or runs uncaptured with a warning;
 * 2. removes the last summary, then empties the report folder, before any
 *    step (or the dependency check) can fail, so no stale evidence survives;
 * 3. hands each reporting step its own report paths (`stepEnv`);
 * 4. after the verdict, publishes the summary atomically, listing only the
 *    steps that ran, and none at all when no step ran;
 * 5. releases the lock.
 *
 * The runner never calls Engine: the caller records after the runner exits.
 */

import fs from "node:fs";
import path from "node:path";

import { JUNIT_ENV, LCOV_ENV } from "../../lib/gate-reports.mjs";

/** The variable that asks for a capture, holding its ID. */
export const CAPTURE_ENV = "ENGINE_GATE_CAPTURE";

/** The summary Engine reads, at the repo root. */
export const SUMMARY_FILE = ".test-ai-results/summary.md";

/** The reports `engine.toml` declares: outside the summary's folder, and outside `test-results/`, which the runner prunes. */
export const REPORTS_DIR = ".gate-reports";

const LOCK_FILE = ".test-ai-results/capture.lock";

/** Engine's capture ID grammar. */
const CAPTURE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/**
 * A step's report files, by the kinds it declares in `reports`.
 *
 * @param {string} repoRoot
 * @param {{ name: string, reports?: string[] }} step
 */
export function reportPaths(repoRoot, step) {
  const dir = path.join(repoRoot, REPORTS_DIR);
  const kinds = step.reports ?? [];
  return {
    ...(kinds.includes("tests") ? { tests: path.join(dir, `${step.name}.junit.xml`) } : {}),
    ...(kinds.includes("coverage") ? { coverage: path.join(dir, `${step.name}.lcov`) } : {}),
  };
}

/**
 * A step's environment: the runner's, without the capture request (so no
 * process a step starts can capture or record again) and without report
 * paths, plus this step's own report paths during a capture.
 *
 * @param {NodeJS.ProcessEnv} env
 * @param {{ repoRoot: string } | null} capture
 * @param {{ name: string, reports?: string[] }} step
 */
export function stepEnv(env, capture, step) {
  const out = { ...env };
  delete out[CAPTURE_ENV];
  delete out[JUNIT_ENV];
  delete out[LCOV_ENV];
  if (capture) {
    const paths = reportPaths(capture.repoRoot, step);
    if (paths.tests) out[JUNIT_ENV] = paths.tests;
    if (paths.coverage) out[LCOV_ENV] = paths.coverage;
  }
  return out;
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** Takes the lock, or returns the PID of the live run that holds it. */
function takeLock(file, pid, isAlive) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, String(pid), { flag: "wx" });
      return { taken: true };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const holder = Number.parseInt(fs.readFileSync(file, "utf8"), 10);
    if (Number.isInteger(holder) && holder > 0 && isAlive(holder)) return { taken: false, holder };
    // Left by a run that died: take it over.
    fs.rmSync(file, { force: true });
  }
  return { taken: false };
}

/**
 * Starts a capture when `env` asks for one. Returns `{}` when it does not,
 * `{ warning }` when it asks but cannot have one (the run goes on
 * uncaptured), or `{ capture }`.
 *
 * @param {string} repoRoot
 * @param {NodeJS.ProcessEnv} env
 * @param {{ pid?: number, isAlive?: (pid: number) => boolean }} [options]
 */
export function openCapture(repoRoot, env, { pid = process.pid, isAlive = processAlive } = {}) {
  const id = env[CAPTURE_ENV];
  if (!id) return {};
  if (!CAPTURE_ID.test(id)) {
    return { warning: `Capture not taken: ${CAPTURE_ENV} is not a capture ID (letters, digits, _ and -, at most 64).` };
  }
  const lock = path.join(repoRoot, LOCK_FILE);
  let held;
  try {
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    held = takeLock(lock, pid, isAlive);
  } catch (error) {
    return { warning: `Capture not taken: cannot take ${LOCK_FILE}: ${error.message}` };
  }
  if (!held.taken) {
    const who = held.holder ? `process ${held.holder}` : "another run";
    return { warning: `Capture not taken: ${who} is capturing in this checkout.` };
  }
  const owns = () => {
    try {
      return fs.readFileSync(lock, "utf8") === String(pid);
    } catch {
      return false;
    }
  };
  const release = () => {
    if (owns()) fs.rmSync(lock, { force: true });
  };
  try {
    // The summary first: Engine reads nothing once it is gone.
    fs.rmSync(path.join(repoRoot, SUMMARY_FILE), { force: true });
    fs.rmSync(path.join(repoRoot, REPORTS_DIR), { recursive: true, force: true });
    fs.mkdirSync(path.join(repoRoot, REPORTS_DIR), { recursive: true });
  } catch (error) {
    release();
    return { warning: `Capture not taken: cannot clear the last capture: ${error.message}` };
  }
  return { capture: { id, repoRoot, owns, release } };
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

/**
 * The summary Engine reads, in its grammar: the start, a line per step that
 * ran (a step skipped after an earlier failure has none), the elapsed time
 * through the verdict and the verdict. `null` when no step ran.
 *
 * @param {{ id: string, startedAt: Date, totalMs: number, passed: boolean,
 *   results: { name: string, passed: boolean, durationMs: number, skipped?: boolean, logPath?: string | null }[],
 *   repoRoot: string }} run
 */
export function formatCaptureSummary({ id, startedAt, totalMs, passed, results, repoRoot }) {
  const ran = results.filter((result) => !result.skipped);
  if (ran.length === 0) return null;
  return [
    "# Test gate capture",
    "",
    `Run started: ${startedAt.toISOString()}`,
    ...ran.map((result) => {
      const log = result.logPath ? ` — ${path.relative(repoRoot, result.logPath)}` : "";
      return `- ${result.passed ? "PASS" : "FAIL"} ${result.name} (${seconds(result.durationMs)})${log}`;
    }),
    `Run elapsed: ${seconds(totalMs)}`,
    `Run result: ${passed ? "PASS" : "FAIL"}`,
    `Capture ID: ${id}`,
    "",
  ].join("\n");
}

/**
 * Publishes the summary whole or not at all. Returns a warning when it could
 * not, which never changes the verdict.
 *
 * @param {{ repoRoot: string, owns: () => boolean }} capture
 * @param {string | null} text
 * @returns {string | null}
 */
export function publishSummary(capture, text) {
  if (text === null) return "Capture not published: no step ran.";
  // Two runs that took over the same dead holder's lock can both believe they
  // hold it; the one that lost it must not publish over reports it shared.
  if (!capture.owns()) return "Capture not published: another run took the capture lock.";
  const file = path.join(capture.repoRoot, SUMMARY_FILE);
  const partial = `${file}.${process.pid}.partial`;
  try {
    fs.writeFileSync(partial, text);
    fs.renameSync(partial, file);
    return null;
  } catch (error) {
    fs.rmSync(partial, { force: true });
    return `Capture not published: ${error.message}`;
  }
}
