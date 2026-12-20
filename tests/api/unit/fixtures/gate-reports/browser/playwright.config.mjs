// The browser projects in miniature for `gate-reports.test.ts`: the same three
// projects and touch split as `web/playwright.config.ts`, with tests that open
// no browser. Everything it writes goes to GATE_FIXTURE_OUT, a temporary folder.
import path from "node:path";
import process from "node:process";

import { defineConfig, devices } from "@playwright/test";

import { withGateJUnit } from "../../../../../../lib/gate-reports.mjs";

const out = process.env.GATE_FIXTURE_OUT;
if (!out) throw new Error("GATE_FIXTURE_OUT is not set");

const TOUCH = "touch/**/*.check.ts";

export default defineConfig({
  testDir: ".",
  outputDir: path.join(out, "playwright"),
  testMatch: "**/*.check.ts",
  reporter: withGateJUnit([["list"]]),
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: TOUCH,
    },
    { name: "phone", use: { ...devices["Pixel 7"] }, testMatch: TOUCH },
    { name: "tablet", use: { ...devices["Galaxy Tab S9"] }, testMatch: TOUCH },
  ],
});
