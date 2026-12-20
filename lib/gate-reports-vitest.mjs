/**
 * Vitest's JUnit reporter for a captured gate run (`gate-reports.mjs`), which
 * warns instead of failing the run when it cannot write its file.
 */

import { JUnitReporter } from "vitest/reporters";

import { reportNotWritten } from "./gate-reports.mjs";

export default class GateJUnitReporter extends JUnitReporter {
  /** @param {{ outputFile: string }} options */
  constructor(options) {
    super(options);
    this.target = options.outputFile;
    this.failed = false;
  }

  /** @param {unknown} error */
  async fail(error) {
    this.failed = true;
    await this.fileFd?.close().catch(() => {});
    this.fileFd = undefined;
    reportNotWritten(this.target, error);
  }

  /** @param {Parameters<JUnitReporter["onInit"]>} args */
  async onInit(...args) {
    try {
      await super.onInit(...args);
    } catch (error) {
      await this.fail(error);
    }
  }

  /** @param {Parameters<JUnitReporter["onTestRunEnd"]>} args */
  async onTestRunEnd(...args) {
    if (this.failed) return;
    try {
      await super.onTestRunEnd(...args);
    } catch (error) {
      await this.fail(error);
    }
  }
}
