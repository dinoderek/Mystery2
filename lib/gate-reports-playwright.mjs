/**
 * The JUnit XML a captured gate run takes from the browser suite
 * (`gate-reports.mjs`). Playwright's own JUnit reporter names a file's suite
 * the same in every project, and fails the run when it cannot write; this one
 * names each suite `<project>/<file>` and warns instead.
 *
 * A test passes when Playwright expected its outcome (a retry that passed
 * counts as passed, as it does in the verdict), fails when it did not, and is
 * skipped when it was; its time is the sum of its attempts. The file holds
 * names, statuses and times, never an error message or a log.
 */

import fs from "node:fs";
import path from "node:path";

import { reportNotWritten } from "./gate-reports.mjs";

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

/** Text as an XML attribute: entities escaped, and control characters, which XML forbids, dropped. */
const escape = (text) =>
  String(text)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/[&<>"]/g, (c) => ENTITIES[c]);

const seconds = (ms) => (ms / 1000).toFixed(3);

/** @param {import("@playwright/test/reporter").TestCase} test */
function testCase(test, suiteName) {
  const outcome = test.outcome();
  const ms = test.results.reduce((sum, result) => sum + result.duration, 0);
  const name = test.titlePath().slice(3).join(" › ");
  const open = `<testcase name="${escape(name)}" classname="${escape(suiteName)}" time="${seconds(ms)}"`;
  if (outcome === "skipped")
    return { xml: `${open}><skipped/></testcase>`, outcome, ms };
  // The status only: the error stays in Playwright's own output.
  if (outcome === "unexpected")
    return { xml: `${open}><failure/></testcase>`, outcome, ms };
  return { xml: `${open}/>`, outcome, ms };
}

export default class GatePlaywrightJUnit {
  /** @param {{ outputFile: string }} options */
  constructor(options) {
    this.outputFile = options.outputFile;
  }

  printsToStdio() {
    return false;
  }

  /** @param {unknown} _config @param {import("@playwright/test/reporter").Suite} suite */
  onBegin(_config, suite) {
    this.root = suite;
  }

  onEnd() {
    try {
      const suites = [];
      for (const project of this.root?.suites ?? []) {
        for (const file of project.suites) {
          const name = `${project.title}/${file.title}`;
          const cases = file.allTests().map((test) => testCase(test, name));
          const failures = cases.filter(
            (c) => c.outcome === "unexpected",
          ).length;
          const skipped = cases.filter((c) => c.outcome === "skipped").length;
          const ms = cases.reduce((sum, c) => sum + c.ms, 0);
          suites.push(
            `<testsuite name="${escape(name)}" tests="${cases.length}" failures="${failures}" skipped="${skipped}" errors="0" time="${seconds(ms)}">`,
            ...cases.map((c) => c.xml),
            "</testsuite>",
          );
        }
      }
      fs.mkdirSync(path.dirname(this.outputFile), { recursive: true });
      fs.writeFileSync(
        this.outputFile,
        [
          '<?xml version="1.0" encoding="UTF-8"?>',
          "<testsuites>",
          ...suites,
          "</testsuites>",
          "",
        ].join("\n"),
      );
    } catch (error) {
      reportNotWritten(this.outputFile, error);
    }
  }
}
