/**
 * The reports a captured gate run adds (`docs/testing.md`, "Capture").
 *
 * The gate runner hands each reporting step its own absolute report paths in
 * the two variables below, and only when a capture was asked for. Without
 * them every function here returns its input unchanged, so an ordinary run,
 * CI and a suite run by hand configure exactly what they always did.
 *
 * Each added report is written by a reporter that catches its own failure:
 * an unwritable report warns and is removed, and never changes the step's
 * exit status or its console output.
 *
 * Imported by `vitest.config.ts`, `web/vite.config.ts` and
 * `web/playwright.config.ts`.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The step's JUnit XML file. */
export const JUNIT_ENV = "MYSTERY_GATE_JUNIT";
/** The step's LCOV tracefile. */
export const LCOV_ENV = "MYSTERY_GATE_LCOV";

/** @param {string} file a module beside this one */
const beside = (file) => fileURLToPath(new URL(file, import.meta.url));

/**
 * Vitest `test` options with the capture's reports added: JUnit beside the
 * existing reporters, and LCOV beside the existing coverage reporters, its
 * source paths relative to `repoRoot`. Coverage is then reported on failure
 * too, so a failed unit step keeps its LCOV; the gate runner removes that
 * step's other coverage output, which a run without capture never writes.
 *
 * @template {Record<string, any>} T
 * @param {T} test the config's `test` options
 * @param {{ root: string, repoRoot: string, env?: NodeJS.ProcessEnv }} where
 *   `root` is Vitest's root, which `coverage.reportsDirectory` is relative to
 * @returns {T}
 */
export function withGateReports(test, { root, repoRoot, env = process.env }) {
  const junit = env[JUNIT_ENV];
  const lcov = env[LCOV_ENV];
  if (!junit && !lcov) return test;
  /** @type {Record<string, any>} */
  const out = { ...test };
  if (junit) {
    out.reporters = [
      ...(test.reporters ?? ["default"]),
      [
        beside("./gate-reports-vitest.mjs"),
        { outputFile: junit, includeConsoleOutput: false },
      ],
    ];
  }
  if (lcov && test.coverage) {
    // Istanbul writes only below the reports directory, by a relative name.
    const dir = path.resolve(
      root,
      test.coverage.reportsDirectory ?? "coverage",
    );
    out.coverage = {
      ...test.coverage,
      reporter: [
        ...test.coverage.reporter,
        [
          beside("./gate-reports-lcov.cjs"),
          {
            file: path.relative(dir, lcov),
            target: lcov,
            projectRoot: repoRoot,
          },
        ],
      ],
      reportOnFailure: true,
    };
  }
  return /** @type {T} */ (out);
}

/**
 * Playwright reporters with the capture's JUnit reporter added, which names
 * each suite by project and file, so a touch journey's phone and tablet runs
 * stay apart; the console reporters keep today's names.
 *
 * @template T
 * @param {T[]} reporters
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {(T | [string, object])[]}
 */
export function withGateJUnit(reporters, env = process.env) {
  const junit = env[JUNIT_ENV];
  if (!junit) return reporters;
  return [
    ...reporters,
    [beside("./gate-reports-playwright.mjs"), { outputFile: junit }],
  ];
}

/**
 * What every added reporter does when it cannot write: say so on stderr,
 * remove whatever it left, and let the step's own result stand.
 *
 * @param {string} file
 * @param {unknown} error
 */
export function reportNotWritten(file, error) {
  const reason = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `gate report not written, the step's result stands: ${file}: ${reason}\n`,
  );
  try {
    fs.rmSync(file, { force: true });
  } catch {
    // A path that cannot be written may not be removable either; the
    // warning above already names it.
  }
}
