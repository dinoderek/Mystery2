// A workspace in miniature for `gate-reports.test.ts`: Vitest rooted one level
// below the "repository" (the fixture folder), with coverage, as `web/` is.
// Everything it writes goes to GATE_FIXTURE_OUT, a temporary folder.
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

import { withGateReports } from "../../../../../../lib/gate-reports.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const out = process.env.GATE_FIXTURE_OUT;
if (!out) throw new Error("GATE_FIXTURE_OUT is not set");

export default defineConfig({
  root,
  cacheDir: path.join(out, "vite"),
  test: withGateReports(
    {
      include: ["src/**/*.check.ts"],
      coverage: {
        provider: "v8",
        reporter: ["json-summary"],
        reportsDirectory: path.join(out, "coverage"),
        include: ["src/**/*.ts"],
        exclude: ["**/*.check.ts"],
      },
    },
    { root, repoRoot: path.dirname(root) },
  ),
});
