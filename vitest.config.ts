import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

import { withGateReports } from "./lib/gate-reports.mjs";

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  // A captured gate run adds its reports; nothing else does.
  test: withGateReports({
    setupFiles: ["./tests/setup-env.ts"],
    include: ["tests/api/**/*.test.ts"],
    exclude: [".claude/**", "**/node_modules/**", "**/dist/**"],
    testTimeout: 15_000,
    hookTimeout: 15_000,
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json", "json-summary", "html"],
      reportsDirectory: "./coverage/api",
      include: [
        "packages/game-engine/src/**/*.ts",
        "packages/shared/src/**/*.ts",
        "evaluation/**/*.ts",
      ],
      exclude: ["**/*.test.ts", "**/node_modules/**", "**/*.d.ts"],
    },
  }, { root: repoRoot, repoRoot }),
});
