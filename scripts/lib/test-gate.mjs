/**
 * Test gate orchestrator — replaces the chained && in `npm test`.
 *
 * `node scripts/run-test-gate.mjs [step ...]` runs only the named steps.
 *
 * Phase 1 (parallel): lint, typecheck, svelte-check, unit tests, the doc
 *                     checks, the gate-coverage check (every test file
 *                     sits under a step's roots and matches its file pattern),
 *                     and the coverage floors, which start once the unit
 *                     steps have written their reports
 * Phase 2 (serial):   integration, API e2e, browser e2e
 *
 * Phase 2 builds the game and runs it against a throwaway database. It needs
 * nothing installed beyond this repo, so every step runs everywhere: there is
 * no environment in which a suite may be skipped or waived. Suites that call a
 * real model are opt-in (`OPT_IN_SUITES`): the gate collects none of their
 * files, and lists them below the verdict with the command that runs them.
 *
 * The two unit steps run with coverage on, and the summary carries what they
 * measured: totals per project, and the files thin enough to be worth naming.
 * The `coverage-floors` step decides the verdict; the summary only reports.
 *
 * Produces timestamped log files in test-results/ and a summary with timing.
 * A run whose caller asked for a capture also writes what Engine records
 * (`gate-capture.mjs`); nothing about it changes the verdict.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { GATE_STEPS, formatOptInSuites, selectSteps } from "./gate-steps.mjs";
import { DEPENDENCY_REMEDY, findDependencyProblems } from "./dependencies.mjs";
import { npmBin } from "./process.mjs";
import {
  clearCoverageReports,
  collectCoverage,
  discardCoverageReports,
  formatCoverageDetail,
  formatCoverageSummary,
} from "./coverage-report.mjs";
import { formatCaptureSummary, openCapture, publishSummary, stepEnv } from "./gate-capture.mjs";

const MAX_RUNS = 5;

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function pruneOldRuns(baseDir) {
  if (!fs.existsSync(baseDir)) return;
  const entries = fs
    .readdirSync(baseDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => ({ name: d.name, path: path.join(baseDir, d.name) }))
    .sort((a, b) => b.name.localeCompare(a.name)); // newest first

  for (const old of entries.slice(MAX_RUNS)) {
    fs.rmSync(old.path, { recursive: true, force: true });
  }
}

function firstErrorLine(logPath) {
  try {
    const lines = fs.readFileSync(logPath, "utf-8").split("\n");
    for (const line of lines) {
      const lower = line.toLowerCase();
      if (
        lower.includes("error") ||
        lower.includes("fail") ||
        lower.includes("✗") ||
        lower.includes("×")
      ) {
        return line.trim().slice(0, 200);
      }
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Run a single step, tee-ing output to both console and a log file.
 * Returns { name, passed, durationMs, logPath }.
 */
function runStep(step, logDir, { repoRoot, env, capture, out, err }) {
  return new Promise((resolve) => {
    const logPath = path.join(logDir, `${step.name}.log`);
    const logStream = fs.createWriteStream(logPath);
    const start = performance.now();

    const child = spawn(step.command ?? npmBin, step.args, {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "pipe"],
      env: stepEnv(env, capture, step),
    });

    const prefix = `[${step.name}] `;

    child.stdout.on("data", (chunk) => {
      logStream.write(chunk);
      for (const line of chunk.toString().split("\n")) {
        if (line) out.write(`${prefix}${line}\n`);
      }
    });

    child.stderr.on("data", (chunk) => {
      logStream.write(chunk);
      for (const line of chunk.toString().split("\n")) {
        if (line) err.write(`${prefix}${line}\n`);
      }
    });

    child.on("close", (code) => {
      logStream.end();
      const durationMs = performance.now() - start;
      const passed = code === 0;
      // A captured unit step reports coverage even when it fails, for its
      // LCOV; remove the rest, which an uncaptured failure never writes.
      if (capture && !passed) discardCoverageReports(repoRoot, step.name);
      resolve({ name: step.name, passed, durationMs, logPath });
    });
  });
}

/** The verdict lines of `summary.log`: a line per step, the Total line, and the opt-in suites. */
function formatVerdict(results, totalMs, overallPass) {
  return [
    "=== Test Gate Summary ===",
    "",
    ...results.map((r) => {
      const status = r.skipped ? "SKIP" : r.passed ? "PASS" : "FAIL";
      const time = r.durationMs
        ? `${(r.durationMs / 1000).toFixed(1)}s`
        : "  -  ";
      const padName = r.name.padEnd(16);
      const padTime = time.padStart(7);
      let line = `${padName} ${padTime}  ${status}`;
      if (!r.passed && !r.skipped && r.logPath) {
        const error = firstErrorLine(r.logPath);
        if (error) line += `\n${"".padEnd(27)}${error}`;
      }
      return line;
    }),
    "─".repeat(40),
    `${"Total".padEnd(16)} ${(totalMs / 1000).toFixed(1).padStart(7)}s  ${overallPass ? "PASS" : "FAIL"}`,
    "",
    ...formatOptInSuites(),
    "",
  ];
}

/**
 * Runs the gate's steps, or only those named, in `repoRoot`. Returns the exit
 * status: 0 when every step passed, 1 when one failed or the dependencies are
 * not usable, 2 for an unknown step name.
 *
 * @param {{ names?: string[], repoRoot?: string, env?: NodeJS.ProcessEnv,
 *   steps?: typeof GATE_STEPS, findDependencies?: (root: string) => string[],
 *   out?: NodeJS.WritableStream, err?: NodeJS.WritableStream }} [options]
 *   `steps` and `findDependencies` exist for tests; a step may name its
 *   `command` (npm by default).
 */
export async function runGate({
  names = [],
  repoRoot = process.cwd(),
  env = process.env,
  steps: allSteps = GATE_STEPS,
  findDependencies = findDependencyProblems,
  out = process.stdout,
  err = process.stderr,
} = {}) {
  const log = (text = "") => out.write(`${text}\n`);
  const warn = (text = "") => err.write(`${text}\n`);

  // Before anything can fail, so a failed run leaves no earlier capture behind.
  const opened = openCapture(repoRoot, env);
  if (opened.warning) warn(opened.warning);
  const capture = opened.capture ?? null;
  try {
    return await run();
  } finally {
    capture?.release();
  }

  async function run() {
    let steps;
    try {
      // `./dev test lint doc-refs` runs only those steps; no names runs them all.
      steps = selectSteps(allSteps, names);
    } catch (error) {
      warn(error.message);
      return 2;
    }

    // A worktree with no dependencies of its own runs against another
    // checkout's code, and fails in ways that look like bugs in this one.
    const dependencyProblems = findDependencies(repoRoot);
    if (dependencyProblems.length > 0) {
      warn(
        `Total: FAIL before any step ran. The dependencies are not usable:\n` +
          `${dependencyProblems.map((line) => `  ${line}`).join("\n")}\n${DEPENDENCY_REMEDY}`,
      );
      return 1;
    }

    const context = { repoRoot, env, capture, out, err };
    const baseDir = path.join(repoRoot, "test-results");
    const runDir = path.join(baseDir, timestamp());
    fs.mkdirSync(runDir, { recursive: true });

    log(`\n=== Test Gate ===`);
    log(`Log directory: ${runDir}`);
    log("");

    clearCoverageReports(repoRoot);

    const results = [];
    const startedAt = new Date();
    const totalStart = performance.now();

    // --- Phase 1: parallel ---
    const phase1Steps = steps.filter((s) => s.phase === 1);
    log(`--- Phase 1 (parallel): ${phase1Steps.map((s) => s.name).join(", ")} ---\n`);

    // A step that names `after` waits for those steps, if they are in this run.
    const started = new Map();
    function start(step) {
      if (!started.has(step.name)) {
        const waits = (step.after ?? [])
          .map((name) => phase1Steps.find((s) => s.name === name))
          .filter(Boolean)
          .map(start);
        started.set(
          step.name,
          Promise.all(waits).then(() => runStep(step, runDir, context)),
        );
      }
      return started.get(step.name);
    }
    const phase1Results = await Promise.all(phase1Steps.map(start));
    results.push(...phase1Results);

    const phase1Failed = phase1Results.filter((r) => !r.passed);
    if (phase1Failed.length > 0) {
      warn(`\nPhase 1 failures: ${phase1Failed.map((r) => r.name).join(", ")}`);
      warn("Skipping phase 2.\n");
    } else {
      // --- Phase 2: serial ---
      const phase2Steps = steps.filter((s) => s.phase === 2);
      log(`\n--- Phase 2 (serial): ${phase2Steps.map((s) => s.name).join(", ")} ---\n`);

      for (const step of phase2Steps) {
        const result = await runStep(step, runDir, context);
        results.push(result);
        if (!result.passed) {
          warn(`\n${step.name} failed — stopping phase 2.\n`);
          // Mark remaining steps as skipped
          const remaining = phase2Steps.slice(phase2Steps.indexOf(step) + 1);
          for (const skipped of remaining) {
            results.push({
              name: skipped.name,
              passed: false,
              durationMs: 0,
              logPath: null,
              skipped: true,
            });
          }
          break;
        }
      }
    }

    const totalMs = performance.now() - totalStart;

    const overallPass = results.every((r) => r.passed);

    // --- Summary ---
    const lines = formatVerdict(results, totalMs, overallPass);

    // --- Coverage ---
    // Reported after the verdict, deliberately: the first question anyone asks a
    // gate log is what failed, and coverage only becomes the interesting number
    // once the answer is "nothing".
    const coverage = collectCoverage({ repoRoot, results });
    fs.writeFileSync(
      path.join(runDir, "coverage.log"),
      formatCoverageDetail(coverage),
    );

    const summary = `${lines.join("\n")}\n${formatCoverageSummary(coverage)}`;
    log(`\n${summary}`);
    fs.writeFileSync(path.join(runDir, "summary.log"), summary);

    if (capture) {
      const text = formatCaptureSummary({
        id: capture.id,
        startedAt,
        totalMs,
        passed: overallPass,
        results,
        repoRoot,
      });
      const problem = publishSummary(capture, text);
      if (problem) warn(problem);
    }

    pruneOldRuns(baseDir);

    return overallPass ? 0 : 1;
  }
}
