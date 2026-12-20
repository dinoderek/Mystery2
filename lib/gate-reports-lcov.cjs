/**
 * Istanbul's LCOV report for a captured gate run (`gate-reports.mjs`), which
 * warns instead of failing the run when it cannot write its file. CommonJS,
 * because Istanbul `require`s a custom report by its path.
 */

const fs = require("node:fs");
const { createRequire } = require("node:module");

// The copy of Istanbul the coverage provider itself uses.
const reports = createRequire(require.resolve("@vitest/coverage-v8"))(
  "istanbul-reports",
);

class GateLcovReport {
  /** @param {{ file: string, target: string, projectRoot: string }} options */
  constructor(options) {
    this.options = options;
  }

  /** @param {unknown} context Istanbul's report context */
  execute(context) {
    try {
      reports.create("lcovonly", this.options).execute(context);
    } catch (error) {
      // `reportNotWritten`, which this CommonJS module cannot import.
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(
        `gate report not written, the step's result stands: ${this.options.target}: ${reason}\n`,
      );
      try {
        fs.rmSync(this.options.target, { force: true });
      } catch {
        // The warning above already names it.
      }
    }
  }
}

module.exports = GateLcovReport;
