import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveWorktreePorts } from '../lib/worktree-ports.mjs';
import { TEST_DATABASE, resolveDatabaseFile } from '../lib/database-target.mjs';
import { withGateJUnit } from '../lib/gate-reports.mjs';

const configDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(configDir, '..');
const { ports } = resolveWorktreePorts(repoRoot);

const port = ports.web;
// 127.0.0.1, not localhost: localhost resolves to ::1 first on this
// machine and the dev server binds IPv4 only, so `page.request` would be
// refused while `page.goto` quietly fell back.
const baseURL = `http://127.0.0.1:${port}`;

// The browser suite plays real sessions, so it gets a database of its own.
// Deterministic rather than a mkdtemp: the config module is re-loaded in every
// worker, and they all have to agree on the same directory. `global-setup.ts`
// empties it at the start of each run and `global-teardown.ts` removes it.
export const E2E_CONFIG_ROOT = path.join(os.tmpdir(), `mystery-e2e-${port}`);
fs.mkdirSync(E2E_CONFIG_ROOT, { recursive: true });

// Pinned rather than left to the worktree-derived name, so `global-setup.ts`
// can empty the file the server is about to open without repeating the
// derivation. It is inside E2E_CONFIG_ROOT either way, never a real database.
export const E2E_DATABASE_FILE = resolveDatabaseFile(TEST_DATABASE, E2E_CONFIG_ROOT, {});

// Touch journeys live under `e2e/touch/`; `testDir` still covers them, so the
// gate's `e2e-browser` root and `gate-coverage` count every one.
const TOUCH_JOURNEYS = 'touch/**/*.test.ts';

export default defineConfig({
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  testDir: './e2e',
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : 4,
  /* Reporter to use (https://playwright.dev/docs/test-reporters), and a captured gate run's JUnit file. */
  reporter: withGateJUnit([['list'], ['html']]),
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('')`. */
    baseURL,

    /* Capture screenshot on failure for debugging */
    screenshot: 'only-on-failure',

    /* Collect trace on failure (no retry needed). See https://playwright.dev/docs/trace-viewer */
    trace: 'retain-on-failure',

    // No 3D: scenes fall back to their illustrations. Software rendering in
    // every journey starves the browser's one GPU process under load and fails
    // unrelated waits. The files that prove a scene replace these at their top
    // level (`docs/testing.md`, "Browser projects").
    launchOptions: { args: ['--disable-webgl', '--disable-webgpu'] },
  },

  /* Configure projects for major browsers */
  projects: [
    {
      // The whole suite, keyboard and mouse. It proves what a keyboard does.
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: TOUCH_JOURNEYS,
    },
    // Phone and tablet: Chromium with touch emulation, so no new browser. They
    // run only the touch journeys, which tap and never press a key.
    {
      name: 'phone',
      use: { ...devices['Pixel 7'] },
      testMatch: TOUCH_JOURNEYS,
    },
    {
      name: 'tablet',
      use: { ...devices['Galaxy Tab S9'] },
      testMatch: TOUCH_JOURNEYS,
    },
  ],

  /* The game server: one process serving both the app and /api. */
  webServer: {
    command: `npm run dev -- --port ${port}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    env: {
      ...process.env,
      MYSTERY_CONFIG_ROOT: E2E_CONFIG_ROOT,
      MYSTERY_DATABASE: TEST_DATABASE,
      // The suite starts the mock case from the menu, which hides it from players.
      MYSTERY_LIST_FIXTURES: '1',
      // The browser suite is mock-only, and mock is chosen by absence. Since a
      // test can now switch the server to live narration for every other test
      // sharing it, point the provider at a closed port: a slip fails here in
      // milliseconds instead of calling openrouter.ai with a throwaway key.
      // `scripts/run-mock-tests.mjs` has the full reasoning.
      OPENROUTER_URL: 'http://127.0.0.1:9/unreachable',
      // The same for the anthropic and claude-cli providers.
      MYSTERY_ANTHROPIC_URL: 'http://127.0.0.1:9',
      CLAUDE_CLI_PATH: '/nonexistent/claude-cli-disabled-in-mock-tests',
      // No run override, whatever the shell exported; the config root has no
      // ai.json, so mock is the only AI.
      AI_PROFILE: '',
      AI_CALL_LOG: '',
    },
  },
});
